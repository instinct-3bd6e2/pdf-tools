/* أدوات PDF — كل المعالجة محلية داخل المتصفح */
(function () {
  "use strict";

  var PDFLib = window.PDFLib;
  var pdfjsLib = window.pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";

  var amiriFontBytes = null;
  function getAmiriFont() {
    if (!amiriFontBytes) {
      return fetch("assets/Amiri-Regular.ttf").then(function (r) {
        if (!r.ok) throw new Error("font");
        return r.arrayBuffer();
      }).then(function (buf) { amiriFontBytes = buf; return buf; });
    }
    return Promise.resolve(amiriFontBytes);
  }

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function toast(msg, kind) {
    var t = $("#toast");
    t.textContent = msg;
    t.className = "toast " + (kind || "");
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.add("hidden"); }, 3500);
  }
  function readBuf(file) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = rej;
      r.readAsArrayBuffer(file);
    });
  }
  function readDataURL(file) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = rej;
      r.readAsDataURL(file);
    });
  }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
  }
  function loadPdf(bytes) {
    return PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
  }
  function baseName(name) { return name.replace(/\.pdf$/i, ""); }

  // parse "1-3,5,8-10" -> [[1,3],[5,5],[8,10]] (1-based, clamped)
  function parseRanges(str, max) {
    var out = [];
    var parts = String(str || "").split(/[,،;]+/);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      var m = p.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
      if (m) {
        var a = parseInt(m[1], 10), b = parseInt(m[2], 10);
        if (a > b) { var t = a; a = b; b = t; }
        out.push([Math.max(1, a), Math.min(max, b)]);
      } else if (/^\d+$/.test(p)) {
        var v = parseInt(p, 10);
        if (v >= 1 && v <= max) out.push([v, v]);
      } else {
        throw new Error("صيغة غير مفهومة: " + p);
      }
    }
    return out;
  }

  // Dropzone factory. accept: e.g. ".pdf" or "image/*". multiple: bool.
  function makeDropzone(opts) {
    var dz = el("div", "dropzone");
    dz.innerHTML = '<span class="dz-icon">' + (opts.icon || "📂") + '</span>' +
      "<strong>" + opts.title + "</strong>" +
      '<div class="dz-hint">' + (opts.hint || "اسحب الملفات هنا أو اضغط للاختيار") + "</div>";
    var input = document.createElement("input");
    input.type = "file";
    input.accept = opts.accept;
    if (opts.multiple) input.multiple = true;
    input.style.display = "none";
    dz.appendChild(input);
    dz.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", function () {
      if (input.files.length) opts.onFiles(Array.prototype.slice.call(input.files));
      input.value = "";
    });
    ["dragover", "dragenter"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add("dragover"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove("dragover"); });
    });
    dz.addEventListener("drop", function (e) {
      var files = Array.prototype.slice.call(e.dataTransfer.files);
      if (!files.length) return;
      if (opts.accept === ".pdf") files = files.filter(function (f) { return /\.pdf$/i.test(f.name) || f.type === "application/pdf"; });
      if (opts.accept === "image/*") files = files.filter(function (f) { return /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name); });
      if (files.length) opts.onFiles(files);
    });
    return dz;
  }

  function embedImage(doc, bytes, mimeOrName) {
    var isPng = /png/i.test(mimeOrName) || bytes[0] === 0x89;
    return isPng ? doc.embedPng(bytes) : doc.embedJpg(bytes);
  }

  /* ---------- tools registry ---------- */
  var tools = [
    { id: "merge", icon: "🔗", title: "دمج PDF", desc: "ادمج عدة ملفات PDF في ملف واحد بالترتيب الذي تريده.", render: renderMerge },
    { id: "split", icon: "✂️", title: "تقسيم PDF", desc: "قسّم ملف PDF إلى صفحات منفصلة أو نطاقات مخصصة.", render: renderSplit },
    { id: "extract", icon: "📤", title: "استخراج صفحات", desc: "استخرج صفحات محددة من ملف PDF في ملف جديد.", render: renderExtract },
    { id: "organize", icon: "🔀", title: "ترتيب الصفحات", desc: "أعد ترتيب الصفحات بالسحب، احذف أو دوّر أي صفحة.", render: renderOrganize },
    { id: "rotate", icon: "🔄", title: "تدوير الصفحات", desc: "دوّر كل الصفحات أو صفحات محددة بأي زاوية.", render: renderRotate },
    { id: "add-image", icon: "🖼️", title: "إضافة صور إلى PDF", desc: "ضع صورًا على أي صفحة وحرّكها وغيّر حجمها.", render: function (c) { renderAnnotate(c, "image"); } },
    { id: "add-text", icon: "✏️", title: "إضافة نص (تعديل)", desc: "أضف نصوصًا عربية أو إنجليزية على أي صفحة، مع اللون والحجم.", render: function (c) { renderAnnotate(c, "text"); } },
    { id: "img-to-pdf", icon: "🖨️", title: "تحويل الصور إلى PDF", desc: "حوّل صور JPG وPNG إلى ملف PDF، كل صورة في صفحة.", render: renderImgToPdf }
  ];

  /* ---------- shared: single PDF pick + page count ---------- */
  function pickOnePdf(container, onReady) {
    var dz = makeDropzone({
      icon: "📄",
      title: "اختر ملف PDF",
      accept: ".pdf",
      onFiles: function (files) {
        var f = files[0];
        readBuf(f).then(function (buf) {
          return loadPdf(buf).then(function (doc) {
            onReady({ file: f, bytes: buf, doc: doc, pages: doc.getPageCount() });
          });
        }).catch(function () { toast("تعذّر قراءة الملف — تأكد أنه PDF سليم وغير محمي بكلمة سر", "err"); });
      }
    });
    container.appendChild(dz);
    return dz;
  }

  /* ================= MERGE ================= */
  function renderMerge(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "دمج ملفات PDF"));
    panel.appendChild(el("p", "tool-desc", "أضف ملفين أو أكثر، رتّبهم، ثم ادمجهم في ملف واحد."));

    var files = []; // {file, bytes, pages}
    var list = el("div", "file-list");
    var actions = el("div", "actions-row");
    var mergeBtn = el("button", "btn btn-primary", "🔗 دمج الملفات");
    mergeBtn.disabled = true;
    var clearBtn = el("button", "btn btn-ghost", "مسح الكل");
    actions.appendChild(mergeBtn); actions.appendChild(clearBtn);

    function refresh() {
      list.innerHTML = "";
      files.forEach(function (f, i) {
        var row = el("div", "file-row");
        row.appendChild(el("span", "fname", f.file.name));
        row.appendChild(el("span", "fmeta", f.pages + " صفحة"));
        var ra = el("span", "row-actions");
        var up = el("button", "icon-btn", "↑"); up.title = "أعلى";
        var dn = el("button", "icon-btn", "↓"); dn.title = "أسفل";
        var del = el("button", "icon-btn danger", "✕"); del.title = "حذف";
        up.onclick = function () { if (i > 0) { files.splice(i - 1, 0, files.splice(i, 1)[0]); refresh(); } };
        dn.onclick = function () { if (i < files.length - 1) { files.splice(i + 1, 0, files.splice(i, 1)[0]); refresh(); } };
        del.onclick = function () { files.splice(i, 1); refresh(); };
        ra.appendChild(up); ra.appendChild(dn); ra.appendChild(del);
        row.appendChild(ra);
        list.appendChild(row);
      });
      mergeBtn.disabled = files.length < 2;
    }
    clearBtn.onclick = function () { files = []; refresh(); };

    var dz = makeDropzone({
      icon: "📚",
      title: "أضف ملفات PDF",
      accept: ".pdf",
      multiple: true,
      onFiles: function (fl) {
        var todoCount = fl.length;
        fl.forEach(function (f) {
          readBuf(f).then(function (buf) {
            return loadPdf(buf).then(function (doc) {
              files.push({ file: f, bytes: buf, pages: doc.getPageCount() });
            });
          }).catch(function () { toast("تعذّر قراءة: " + f.name, "err"); })
            .finally(function () { todoCount--; refresh(); });
        });
      }
    });

    var prog = wrapProg();
    mergeBtn.onclick = function () {
      mergeBtn.disabled = true;
      prog.set(5, "جاري الدمج…");
      var out;
      PDFLib.PDFDocument.create().then(function (d) {
        out = d;
        var chain = Promise.resolve();
        var done = 0;
        files.forEach(function (f) {
          chain = chain.then(function () {
            return loadPdf(f.bytes).then(function (src) {
              return out.copyPages(src, src.getPageIndices()).then(function (pages) {
                pages.forEach(function (p) { out.addPage(p); });
                done++;
                prog.set(5 + 85 * done / files.length, "دمج " + done + " من " + files.length + "…");
              });
            });
          });
        });
        return chain;
      }).then(function () { return out.save(); })
        .then(function (bytes) {
          prog.done();
          downloadBlob(new Blob([bytes], { type: "application/pdf" }), "merged.pdf");
          toast("تم الدمج بنجاح ✓", "ok");
        })
        .catch(function () { toast("حدث خطأ أثناء الدمج", "err"); })
        .finally(function () { mergeBtn.disabled = files.length < 2; });
    };

    panel.appendChild(dz);
    panel.appendChild(list);
    panel.appendChild(actions);
    panel.appendChild(prog);
    c.appendChild(panel);
  }

  // makeProgress appends its element to a container; adapt: build progress into a div
  function wrapProg() {
    var holder = el("div");
    var wrap = el("div", "progress-wrap");
    var bar = el("div", "progress-bar");
    var fill = el("div");
    bar.appendChild(fill);
    var txt = el("div", "progress-text");
    wrap.appendChild(bar); wrap.appendChild(txt);
    holder.appendChild(wrap);
    holder.set = function (pct, msg) { wrap.classList.add("show"); fill.style.width = Math.round(pct) + "%"; txt.textContent = msg || ""; };
    holder.done = function () { fill.style.width = "100%"; setTimeout(function () { wrap.classList.remove("show"); }, 800); };
    return holder;
  }

  /* ================= SPLIT ================= */
  function renderSplit(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "تقسيم ملف PDF"));
    panel.appendChild(el("p", "tool-desc", "حمّل ملف PDF ثم اختر طريقة التقسيم. النتيجة ملف مضغوط (ZIP) يحتوي الأجزاء."));
    var state = null;
    var body = el("div");
    panel.appendChild(body);

    pickOnePdf(panel, function (info) {
      state = info;
      body.innerHTML = "";

      var infoRow = el("div", "file-row");
      infoRow.appendChild(el("span", "fname", info.file.name));
      infoRow.appendChild(el("span", "fmeta", info.pages + " صفحة"));
      body.appendChild(infoRow);

      var modeField = el("div", "field");
      modeField.appendChild(el("label", null, "طريقة التقسيم"));
      var radios = el("div", "radio-row");
      radios.innerHTML =
        '<label><input type="radio" name="splitmode" value="each" checked> كل صفحة في ملف منفصل</label>' +
        '<label><input type="radio" name="splitmode" value="ranges"> نطاقات مخصصة</label>';
      modeField.appendChild(radios);
      body.appendChild(modeField);

      var rangeField = el("div", "field hidden");
      rangeField.appendChild(el("label", null, "النطاقات"));
      var rangeInput = document.createElement("input");
      rangeInput.type = "text";
      rangeInput.placeholder = "مثال: 1-3, 5, 8-10";
      rangeInput.dir = "ltr";
      rangeField.appendChild(rangeInput);
      rangeField.appendChild(el("div", "hint", "كل نطاق سيصبح ملف PDF منفصل. الصفحات من 1 إلى " + info.pages));
      body.appendChild(rangeField);

      radios.addEventListener("change", function () {
        var v = radios.querySelector("input:checked").value;
        rangeField.classList.toggle("hidden", v !== "ranges");
      });

      var actions = el("div", "actions-row");
      var go = el("button", "btn btn-primary", "✂️ تقسيم");
      actions.appendChild(go);
      body.appendChild(actions);
      var prog = wrapProg(); body.appendChild(prog);

      go.onclick = function () {
        var v = radios.querySelector("input:checked").value;
        var ranges;
        try {
          ranges = v === "each"
            ? Array.from({ length: info.pages }, function (_, i) { return [i + 1, i + 1]; })
            : parseRanges(rangeInput.value, info.pages);
        } catch (e) { toast(e.message, "err"); return; }
        if (!ranges.length) { toast("حدد نطاقًا واحدًا على الأقل", "err"); return; }

        go.disabled = true;
        prog.set(5, "جاري التقسيم…");
        var zip = new JSZip();
        var chain = Promise.resolve();
        ranges.forEach(function (rg, idx) {
          chain = chain.then(function () {
            return PDFLib.PDFDocument.create().then(function (out) {
              var idxs = [];
              for (var p = rg[0]; p <= rg[1]; p++) idxs.push(p - 1);
              return out.copyPages(info.doc, idxs).then(function (pages) {
                pages.forEach(function (p) { out.addPage(p); });
                return out.save().then(function (bytes) {
                  var name = baseName(info.file.name) + "-صفحات-" + rg[0] + (rg[1] > rg[0] ? "-" + rg[1] : "") + ".pdf";
                  zip.file(name, bytes);
                  prog.set(5 + 80 * (idx + 1) / ranges.length, "جهّز " + (idx + 1) + " من " + ranges.length);
                });
              });
            });
          });
        });
        chain.then(function () {
          prog.set(92, "جاري ضغط الملفات…");
          return zip.generateAsync({ type: "blob" });
        }).then(function (blob) {
          prog.done();
          downloadBlob(blob, baseName(info.file.name) + "-مقسم.zip");
          toast("تم التقسيم بنجاح ✓", "ok");
        }).catch(function () { toast("حدث خطأ أثناء التقسيم", "err"); })
          .finally(function () { go.disabled = false; });
      };
    });
    c.appendChild(panel);
  }

  /* ================= EXTRACT ================= */
  function renderExtract(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "استخراج صفحات"));
    panel.appendChild(el("p", "tool-desc", "اختر الصفحات التي تريدها وسيتم حفظها في ملف PDF واحد جديد."));
    var body = el("div");
    panel.appendChild(body);

    pickOnePdf(panel, function (info) {
      body.innerHTML = "";
      var infoRow = el("div", "file-row");
      infoRow.appendChild(el("span", "fname", info.file.name));
      infoRow.appendChild(el("span", "fmeta", info.pages + " صفحة"));
      body.appendChild(infoRow);

      var f = el("div", "field");
      f.appendChild(el("label", null, "الصفحات المطلوبة"));
      var input = document.createElement("input");
      input.type = "text";
      input.placeholder = "مثال: 1-3, 5, 8";
      input.dir = "ltr";
      f.appendChild(input);
      f.appendChild(el("div", "hint", "ستُحفظ كل الصفحات المحددة في ملف واحد بالترتيب. من 1 إلى " + info.pages));
      body.appendChild(f);

      var actions = el("div", "actions-row");
      var go = el("button", "btn btn-primary", "📤 استخراج");
      actions.appendChild(go);
      body.appendChild(actions);
      var prog = wrapProg(); body.appendChild(prog);

      go.onclick = function () {
        var ranges;
        try { ranges = parseRanges(input.value, info.pages); }
        catch (e) { toast(e.message, "err"); return; }
        if (!ranges.length) { toast("حدد صفحة واحدة على الأقل", "err"); return; }
        var idxs = [];
        ranges.forEach(function (rg) { for (var p = rg[0]; p <= rg[1]; p++) idxs.push(p - 1); });
        go.disabled = true;
        prog.set(30, "جاري الاستخراج…");
        PDFLib.PDFDocument.create().then(function (out) {
          return out.copyPages(info.doc, idxs).then(function (pages) {
            pages.forEach(function (p) { out.addPage(p); });
            prog.set(70, "جاري الحفظ…");
            return out.save();
          });
        }).then(function (bytes) {
          prog.done();
          downloadBlob(new Blob([bytes], { type: "application/pdf" }), baseName(info.file.name) + "-مستخرج.pdf");
          toast("تم الاستخراج بنجاح ✓", "ok");
        }).catch(function () { toast("حدث خطأ", "err"); })
          .finally(function () { go.disabled = false; });
      };
    });
    c.appendChild(panel);
  }

  /* ================= ORGANIZE (reorder / delete / rotate) ================= */
  function renderOrganize(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "ترتيب الصفحات"));
    panel.appendChild(el("p", "tool-desc", "اسحب الصفحات لإعادة ترتيبها، دوّر أو احذف أي صفحة، ثم احفظ الملف الجديد."));
    var body = el("div");
    panel.appendChild(body);

    pickOnePdf(panel, function (info) {
      body.innerHTML = "";
      var pages = []; // {srcIndex, rotation, deleted}
      for (var i = 0; i < info.pages; i++) pages.push({ srcIndex: i, rotation: 0, deleted: false });

      var toolbar = el("div", "actions-row");
      var saveBtn = el("button", "btn btn-primary", "💾 حفظ الملف الجديد");
      toolbar.appendChild(saveBtn);
      var countInfo = el("span", "hint", "");
      toolbar.appendChild(countInfo);
      body.appendChild(toolbar);

      var grid = el("div", "thumb-grid");
      body.appendChild(grid);
      var prog = wrapProg(); body.appendChild(prog);

      function activePages() { return pages.filter(function (p) { return !p.deleted; }); }

      function refreshCount() {
        countInfo.textContent = "عدد الصفحات: " + activePages().length + " من " + pages.length;
        saveBtn.disabled = activePages().length === 0;
      }

      function drawThumb(thumbEl, page) {
        var canvas = thumbEl.querySelector("canvas");
        var rot = (page.rotation % 360 + 360) % 360;
        pdfjsLib.getDocument({ data: info.bytes.slice(0) }).promise.then(function (pdf) {
          return pdf.getPage(page.srcIndex + 1).then(function (pg) {
            var base = pg.getViewport({ scale: 1 });
            var w = rot % 180 === 0 ? base.width : base.height;
            var scale = 130 / w;
            var vp = pg.getViewport({ scale: scale, rotation: (base.rotate + rot) % 360 });
            canvas.width = vp.width; canvas.height = vp.height;
            return pg.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
          });
        }).catch(function () { /* thumbnail فقط */ });
      }

      function rebuild() {
        grid.innerHTML = "";
        var dragIdx = null;
        pages.forEach(function (page, idx) {
          if (page.deleted) return;
          var t = el("div", "thumb");
          t.draggable = true;
          var canvas = document.createElement("canvas");
          t.appendChild(canvas);
          t.appendChild(el("div", "pnum", "صفحة " + (page.srcIndex + 1) + (page.rotation ? " ⟳" + page.rotation + "°" : "")));
          var ta = el("div", "thumb-actions");
          var left = el("button", "icon-btn", "→"); left.title = "نقل للخلف";
          var right = el("button", "icon-btn", "←"); right.title = "نقل للأمام";
          var rot = el("button", "icon-btn", "⟳"); rot.title = "تدوير 90°";
          var del = el("button", "icon-btn danger", "🗑"); del.title = "حذف الصفحة";
          left.onclick = function () { if (idx > 0) { pages.splice(idx - 1, 0, pages.splice(idx, 1)[0]); rebuild(); } };
          right.onclick = function () { if (idx < pages.length - 1) { pages.splice(idx + 1, 0, pages.splice(idx, 1)[0]); rebuild(); } };
          rot.onclick = function () { page.rotation = (page.rotation + 90) % 360; rebuild(); };
          del.onclick = function () { page.deleted = true; rebuild(); };
          ta.appendChild(left); ta.appendChild(right); ta.appendChild(rot); ta.appendChild(del);
          t.appendChild(ta);

          t.addEventListener("dragstart", function (e) { dragIdx = idx; t.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
          t.addEventListener("dragend", function () { t.classList.remove("dragging"); });
          t.addEventListener("dragover", function (e) { e.preventDefault(); t.classList.add("drag-target"); });
          t.addEventListener("dragleave", function () { t.classList.remove("drag-target"); });
          t.addEventListener("drop", function (e) {
            e.preventDefault(); t.classList.remove("drag-target");
            if (dragIdx === null || dragIdx === idx) return;
            var moved = pages.splice(dragIdx, 1)[0];
            pages.splice(idx, 0, moved);
            rebuild();
          });

          grid.appendChild(t);
          drawThumb(t, page);
        });
        refreshCount();
      }
      rebuild();

      saveBtn.onclick = function () {
        var act = activePages();
        if (!act.length) return;
        saveBtn.disabled = true;
        prog.set(20, "جاري بناء الملف…");
        PDFLib.PDFDocument.create().then(function (out) {
          return out.copyPages(info.doc, act.map(function (p) { return p.srcIndex; })).then(function (copied) {
            copied.forEach(function (p, i) {
              var extra = act[i].rotation % 360;
              if (extra) {
                var cur = p.getRotation().angle;
                p.setRotation(PDFLib.degrees((cur + extra) % 360));
              }
              out.addPage(p);
            });
            prog.set(70, "جاري الحفظ…");
            return out.save();
          });
        }).then(function (bytes) {
          prog.done();
          downloadBlob(new Blob([bytes], { type: "application/pdf" }), baseName(info.file.name) + "-مرتب.pdf");
          toast("تم الحفظ بنجاح ✓", "ok");
        }).catch(function () { toast("حدث خطأ", "err"); })
          .finally(function () { saveBtn.disabled = false; });
      };
    });
    c.appendChild(panel);
  }

  /* ================= ROTATE ================= */
  function renderRotate(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "تدوير الصفحات"));
    panel.appendChild(el("p", "tool-desc", "دوّر كل الصفحات أو نطاقًا محددًا بمقدار 90 أو 180 أو 270 درجة."));
    var body = el("div");
    panel.appendChild(body);

    pickOnePdf(panel, function (info) {
      body.innerHTML = "";
      var infoRow = el("div", "file-row");
      infoRow.appendChild(el("span", "fname", info.file.name));
      infoRow.appendChild(el("span", "fmeta", info.pages + " صفحة"));
      body.appendChild(infoRow);

      var scopeField = el("div", "field");
      scopeField.appendChild(el("label", null, "الصفحات"));
      var radios = el("div", "radio-row");
      radios.innerHTML =
        '<label><input type="radio" name="rotscope" value="all" checked> كل الصفحات</label>' +
        '<label><input type="radio" name="rotscope" value="some"> صفحات محددة</label>';
      scopeField.appendChild(radios);
      body.appendChild(scopeField);

      var rangeField = el("div", "field hidden");
      var rangeInput = document.createElement("input");
      rangeInput.type = "text"; rangeInput.placeholder = "مثال: 1, 4-6"; rangeInput.dir = "ltr";
      rangeField.appendChild(rangeInput);
      body.appendChild(rangeField);
      radios.addEventListener("change", function () {
        rangeField.classList.toggle("hidden", radios.querySelector("input:checked").value !== "some");
      });

      var angField = el("div", "field");
      angField.appendChild(el("label", null, "زاوية التدوير"));
      var ang = document.createElement("select");
      ang.innerHTML = "<option value='90'>90° مع عقارب الساعة</option><option value='180'>180°</option><option value='270'>270° (90° عكس العقارب)</option>";
      angField.appendChild(ang);
      body.appendChild(angField);

      var actions = el("div", "actions-row");
      var go = el("button", "btn btn-primary", "🔄 تدوير وحفظ");
      actions.appendChild(go);
      body.appendChild(actions);
      var prog = wrapProg(); body.appendChild(prog);

      go.onclick = function () {
        var scope = radios.querySelector("input:checked").value;
        var angle = parseInt(ang.value, 10);
        var target = {};
        if (scope === "all") {
          for (var i = 0; i < info.pages; i++) target[i] = true;
        } else {
          var ranges;
          try { ranges = parseRanges(rangeInput.value, info.pages); }
          catch (e) { toast(e.message, "err"); return; }
          if (!ranges.length) { toast("حدد صفحة واحدة على الأقل", "err"); return; }
          ranges.forEach(function (rg) { for (var p = rg[0]; p <= rg[1]; p++) target[p - 1] = true; });
        }
        go.disabled = true;
        prog.set(40, "جاري التدوير…");
        loadPdf(info.bytes).then(function (doc) {
          doc.getPages().forEach(function (pg, i) {
            if (target[i]) {
              var cur = pg.getRotation().angle;
              pg.setRotation(PDFLib.degrees((cur + angle) % 360));
            }
          });
          prog.set(75, "جاري الحفظ…");
          return doc.save();
        }).then(function (bytes) {
          prog.done();
          downloadBlob(new Blob([bytes], { type: "application/pdf" }), baseName(info.file.name) + "-مدور.pdf");
          toast("تم التدوير بنجاح ✓", "ok");
        }).catch(function () { toast("حدث خطأ", "err"); })
          .finally(function () { go.disabled = false; });
      };
    });
    c.appendChild(panel);
  }

  /* ================= IMAGES TO PDF ================= */
  function renderImgToPdf(c) {
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, "تحويل الصور إلى PDF"));
    panel.appendChild(el("p", "tool-desc", "أضف صور JPG أو PNG، رتّبها، وحوّلها إلى ملف PDF واحد."));

    var files = []; // {file, bytes, isPng, url}
    var list = el("div", "file-list");
    var actions = el("div", "actions-row");
    var go = el("button", "btn btn-primary", "🖨️ تحويل إلى PDF");
    go.disabled = true;
    var clearBtn = el("button", "btn btn-ghost", "مسح الكل");
    actions.appendChild(go); actions.appendChild(clearBtn);

    var sizeField = el("div", "field");
    sizeField.appendChild(el("label", null, "حجم الصفحة"));
    var sizeSel = document.createElement("select");
    sizeSel.innerHTML =
      "<option value='fit'>بحجم الصورة نفسها</option>" +
      "<option value='a4'>A4 (الصورة تتوسط الصفحة)</option>";
    sizeField.appendChild(sizeSel);

    function refresh() {
      list.innerHTML = "";
      files.forEach(function (f, i) {
        var row = el("div", "file-row");
        if (f.url) {
          var img = document.createElement("img");
          img.src = f.url;
          img.style.cssText = "width:38px;height:38px;object-fit:cover;border-radius:8px;";
          row.appendChild(img);
        }
        row.appendChild(el("span", "fname", f.file.name));
        var ra = el("span", "row-actions");
        var up = el("button", "icon-btn", "↑");
        var dn = el("button", "icon-btn", "↓");
        var del = el("button", "icon-btn danger", "✕");
        up.onclick = function () { if (i > 0) { files.splice(i - 1, 0, files.splice(i, 1)[0]); refresh(); } };
        dn.onclick = function () { if (i < files.length - 1) { files.splice(i + 1, 0, files.splice(i, 1)[0]); refresh(); } };
        del.onclick = function () { if (f.url) URL.revokeObjectURL(f.url); files.splice(i, 1); refresh(); };
        ra.appendChild(up); ra.appendChild(dn); ra.appendChild(del);
        row.appendChild(ra);
        list.appendChild(row);
      });
      go.disabled = files.length === 0;
    }
    clearBtn.onclick = function () { files = []; refresh(); };

    var dz = makeDropzone({
      icon: "🖼️",
      title: "أضف الصور",
      hint: "JPG أو PNG — اسحبها هنا أو اضغط للاختيار",
      accept: "image/*",
      multiple: true,
      onFiles: function (fl) {
        fl.forEach(function (f) {
          if (/webp|gif|bmp/i.test(f.type) || /\.(webp|gif|bmp)$/i.test(f.name)) {
            // حوّل إلى PNG عبر canvas
            readDataURL(f).then(function (url) {
              var im = new Image();
              im.onload = function () {
                var cv = document.createElement("canvas");
                cv.width = im.naturalWidth; cv.height = im.naturalHeight;
                cv.getContext("2d").drawImage(im, 0, 0);
                cv.toBlob(function (b) {
                  b.arrayBuffer().then(function (buf) {
                    files.push({ file: f, bytes: buf, isPng: true, url: URL.createObjectURL(b) });
                    refresh();
                  });
                }, "image/png");
              };
              im.src = url;
            });
            return;
          }
          readBuf(f).then(function (buf) {
            files.push({ file: f, bytes: buf, isPng: /png/i.test(f.type) || /\.png$/i.test(f.name), url: URL.createObjectURL(new Blob([buf])) });
            refresh();
          });
        });
      }
    });

    go.onclick = function () {
      go.disabled = true;
      var prog = wrapProg(); panel.appendChild(prog);
      prog.set(10, "جاري التحويل…");
      PDFLib.PDFDocument.create().then(function (doc) {
        var chain = Promise.resolve();
        var done = 0;
        files.forEach(function (f) {
          chain = chain.then(function () {
            return embedImage(doc, f.bytes, f.isPng ? "png" : "jpg").then(function (img) {
              if (sizeSel.value === "a4") {
                var W = 595.28, H = 841.89, m = 36;
                var s = Math.min((W - 2 * m) / img.width, (H - 2 * m) / img.height, 1);
                var w = img.width * s, h = img.height * s;
                var page = doc.addPage([W, H]);
                page.drawImage(img, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
              } else {
                var page = doc.addPage([img.width, img.height]);
                page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
              }
              done++;
              prog.set(10 + 80 * done / files.length, "أضيف " + done + " من " + files.length);
            });
          });
        });
        return chain.then(function () { return doc.save(); });
      }).then(function (bytes) {
        prog.done();
        downloadBlob(new Blob([bytes], { type: "application/pdf" }), "صور.pdf");
        toast("تم التحويل بنجاح ✓", "ok");
      }).catch(function () { toast("حدث خطأ أثناء التحويل", "err"); })
        .finally(function () { go.disabled = false; });
    };

    panel.appendChild(dz);
    panel.appendChild(list);
    panel.appendChild(sizeField);
    panel.appendChild(actions);
    c.appendChild(panel);
  }

  /* ================= ANNOTATE (add text / images onto pages) ================= */
  function renderAnnotate(c, mode) {
    var isText = mode === "text";
    var panel = el("div", "panel");
    panel.appendChild(el("h2", null, isText ? "إضافة نص على PDF" : "إضافة صور على PDF"));
    panel.appendChild(el("p", "tool-desc",
      isText ? "اكتب نصًا (عربي أو إنجليزي)، ضعه في مكانه على الصفحة بالسحب، وغيّر حجمه ولونه."
             : "اختر صورة، ضعها في مكانها على الصفحة بالسحب، وغيّر حجمها."));
    var body = el("div");
    panel.appendChild(body);

    pickOnePdf(panel, function (info) {
      body.innerHTML = "";

      var layout = el("div", "editor-layout");
      var stageWrap = el("div", "stage-wrap");
      var stage = el("div", "stage");
      var canvas = document.createElement("canvas");
      stage.appendChild(canvas);
      stageWrap.appendChild(stage);
      var pager = el("div", "pager");
      var prevB = el("button", null, "‹ السابق");
      var nextB = el("button", null, "التالي ›");
      var pinfo = el("span", "pinfo", "");
      pager.appendChild(prevB); pager.appendChild(pinfo); pager.appendChild(nextB);
      stageWrap.appendChild(pager);

      var side = el("div", "editor-side");

      // add-new card
      var addCard = el("div", "card");
      addCard.appendChild(el("h4", null, isText ? "نص جديد" : "صورة جديدة"));
      var textInput, colorInput, sizeInput, imgDz;
      if (isText) {
        textInput = document.createElement("textarea");
        textInput.rows = 2;
        textInput.placeholder = "اكتب النص هنا…";
        addCard.appendChild(textInput);
        var row1 = el("div", "field");
        row1.appendChild(el("label", null, "الحجم"));
        sizeInput = document.createElement("input");
        sizeInput.type = "number"; sizeInput.min = 8; sizeInput.max = 200; sizeInput.value = 22;
        row1.appendChild(sizeInput);
        addCard.appendChild(row1);
        var row2 = el("div", "field");
        row2.appendChild(el("label", null, "اللون"));
        colorInput = document.createElement("input");
        colorInput.type = "color"; colorInput.value = "#d00000";
        colorInput.style.cssText = "width:60px;height:34px;border:1px solid var(--line);border-radius:8px;background:#fff;cursor:pointer;";
        row2.appendChild(colorInput);
        addCard.appendChild(row2);
        var addTxtBtn = el("button", "btn btn-primary", "＋ أضف النص للصفحة");
        addTxtBtn.style.width = "100%";
        addCard.appendChild(addTxtBtn);
      } else {
        imgDz = makeDropzone({
          icon: "🖼️",
          title: "اختر صورة لإضافتها",
          hint: "JPG أو PNG",
          accept: "image/*",
          onFiles: function (fl) { addImageItem(fl[0]); }
        });
        imgDz.style.padding = "18px 10px";
        addCard.appendChild(imgDz);
      }
      side.appendChild(addCard);

      // selected item card
      var selCard = el("div", "card hidden");
      selCard.appendChild(el("h4", null, "العنصر المحدد"));
      var selSizeField = el("div", "field");
      selSizeField.appendChild(el("label", null, isText ? "حجم الخط (نقطة)" : "العرض (نقطة)"));
      var selSize = document.createElement("input");
      selSize.type = "number"; selSize.min = 5; selSize.max = 2000;
      selSizeField.appendChild(selSize);
      selCard.appendChild(selSizeField);
      var delItem = el("button", "btn btn-ghost", "🗑 حذف العنصر");
      delItem.style.width = "100%";
      selCard.appendChild(delItem);
      side.appendChild(selCard);

      // items list card
      var listCard = el("div", "card");
      listCard.appendChild(el("h4", null, "العناصر المضافة"));
      var itemsList = el("div", "items-list");
      listCard.appendChild(itemsList);
      side.appendChild(listCard);

      layout.appendChild(stageWrap);
      layout.appendChild(side);
      body.appendChild(layout);

      var note = el("div", "note-box", "ملاحظة: هذه الإضافات تُرسم فوق الصفحة الأصلية ولا تعدّل محتواها الأصلي. اسحب أي عنصر لتغيير مكانه.");
      body.appendChild(note);

      var actions = el("div", "actions-row");
      var saveBtn = el("button", "btn btn-primary", "💾 حفظ الملف مع الإضافات");
      actions.appendChild(saveBtn);
      body.appendChild(actions);
      var prog = wrapProg(); body.appendChild(prog);

      // ---- editor state ----
      var pdfDoc = null;       // pdf.js doc
      var pageNo = 1;
      var scale = 1.6;         // render scale
      var viewport = null;
      var cssW = {};           // pageNo -> displayed css width
      var baseW = {};          // pageNo -> page width in points
      var currentFx = 1;       // points per css px on the current page
      var items = [];          // {id, type, page, x, y, w, h (css px at render scale), text?, fontSize?, color?, imgBytes?, isPng?, url?}
      var nextId = 1;
      var selectedId = null;

      pdfjsLib.getDocument({ data: info.bytes.slice(0) }).promise.then(function (d) {
        pdfDoc = d;
        renderPage();
      });

      function renderPage() {
        if (!pdfDoc) return;
        pdfDoc.getPage(pageNo).then(function (pg) {
          viewport = pg.getViewport({ scale: scale });
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          baseW[pageNo] = pg.getViewport({ scale: 1 }).width;
          cssW[pageNo] = canvas.clientWidth || viewport.width;
          currentFx = baseW[pageNo] / cssW[pageNo];
          pinfo.textContent = "صفحة " + pageNo + " من " + info.pages;
          var ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          pg.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
            drawOverlays();
          });
        });
      }

      function drawOverlays() {
        stage.querySelectorAll(".overlay-item").forEach(function (n) { n.remove(); });
        items.filter(function (it) { return it.page === pageNo; }).forEach(function (it) {
          var d = el("div", "overlay-item" + (it.id === selectedId ? " selected" : ""));
          d.style.left = it.x + "px";
          d.style.top = it.y + "px";
          d.style.width = it.w + "px";
          if (it.type === "text") {
            var span = el("span", "txt");
            span.textContent = it.text;
            span.style.fontSize = it.fontSize / currentFx + "px";
            span.style.color = it.color;
            span.style.fontFamily = "'AmiriPreview', 'Segoe UI', Tahoma, sans-serif";
            d.style.height = "auto";
            d.style.width = "auto";
            d.style.maxWidth = (canvas.clientWidth - it.x - 8) + "px";
            d.appendChild(span);
          } else {
            var im = document.createElement("img");
            im.src = it.url;
            im.draggable = false;
            d.style.height = it.h + "px";
            d.appendChild(im);
          }
          d.addEventListener("pointerdown", function (e) {
            e.preventDefault();
            select(it.id);
            var sx = e.clientX, sy = e.clientY, ox = it.x, oy = it.y;
            function mv(ev) {
              it.x = Math.max(0, Math.min(canvas.clientWidth - 20, ox + ev.clientX - sx));
              it.y = Math.max(0, Math.min(canvas.clientHeight - 14, oy + ev.clientY - sy));
              d.style.left = it.x + "px";
              d.style.top = it.y + "px";
            }
            function up() {
              window.removeEventListener("pointermove", mv);
              window.removeEventListener("pointerup", up);
            }
            window.addEventListener("pointermove", mv);
            window.addEventListener("pointerup", up);
          });
          stage.appendChild(d);
        });
        refreshList();
      }

      function select(id) {
        selectedId = id;
        var it = items.find(function (x) { return x.id === id; });
        selCard.classList.toggle("hidden", !it);
        if (it) {
          selSize.value = it.type === "text" ? it.fontSize : Math.round(it.w * currentFx);
        }
        drawOverlays();
      }

      selSize.addEventListener("input", function () {
        var it = items.find(function (x) { return x.id === selectedId; });
        if (!it) return;
        var v = parseFloat(selSize.value);
        if (!(v > 0)) return;
        if (it.type === "text") {
          it.fontSize = v;
        } else {
          var ratio = it.h / it.w;
          it.w = v / currentFx;
          it.h = it.w * ratio;
        }
        drawOverlays();
      });

      delItem.addEventListener("click", function () {
        var i = items.findIndex(function (x) { return x.id === selectedId; });
        if (i >= 0) {
          if (items[i].url) URL.revokeObjectURL(items[i].url);
          items.splice(i, 1);
        }
        selectedId = null;
        selCard.classList.add("hidden");
        drawOverlays();
      });

      function refreshList() {
        itemsList.innerHTML = "";
        if (!items.length) {
          itemsList.appendChild(el("div", "hint", "لا توجد عناصر بعد."));
          return;
        }
        items.forEach(function (it) {
          var chip = el("div", "item-chip" + (it.id === selectedId ? " active" : ""));
          var lbl = it.type === "text" ? ("نص: " + it.text.slice(0, 24)) : "صورة";
          chip.appendChild(el("span", "lbl", lbl));
          chip.appendChild(el("span", "fmeta", "ص " + it.page));
          chip.onclick = function () {
            if (it.page !== pageNo) { pageNo = it.page; renderPage(); }
            select(it.id);
          };
          itemsList.appendChild(chip);
        });
      }

      if (isText) {
        addCard.querySelector(".btn").addEventListener("click", function () {
          var t = textInput.value.trim();
          if (!t) { toast("اكتب نصًا أولًا", "err"); return; }
          var fs = Math.max(8, Math.min(200, parseFloat(sizeInput.value) || 22));
          items.push({
            id: nextId++, type: "text", page: pageNo,
            x: 30, y: 30, w: 0, h: 0,
            text: t, fontSize: fs, color: colorInput.value
          });
          textInput.value = "";
          select(nextId - 1);
        });
      }

      function addImageItem(file) {
        readBuf(file).then(function (buf) {
          var isPng = /png/i.test(file.type) || /\.png$/i.test(file.name);
          var url = URL.createObjectURL(new Blob([buf]));
          var im = new Image();
          im.onload = function () {
            var w = Math.min(180, im.naturalWidth);
            var h = w * im.naturalHeight / im.naturalWidth;
            items.push({
              id: nextId++, type: "image", page: pageNo,
              x: 30, y: 30, w: w, h: h,
              imgBytes: buf, isPng: isPng, url: url
            });
            select(nextId - 1);
          };
          im.src = url;
        });
      }

      prevB.onclick = function () { if (pageNo > 1) { pageNo--; renderPage(); } };
      nextB.onclick = function () { if (pageNo < info.pages) { pageNo++; renderPage(); } };

      saveBtn.onclick = function () {
        if (!items.length) { toast("أضف عنصرًا واحدًا على الأقل", "err"); return; }
        saveBtn.disabled = true;
        prog.set(10, "جاري التحضير…");
        var doc, amiri;
        loadPdf(info.bytes).then(function (d) {
          doc = d;
          doc.registerFontkit(window.fontkit);
          return getAmiriFont();
        }).then(function (fontBytes) {
          return doc.embedFont(fontBytes);
        }).then(function (font) {
          amiri = font;
          var chain = Promise.resolve();
          var done = 0;
          items.forEach(function (it) {
            chain = chain.then(function () {
              var page = doc.getPage(it.page - 1);
              var size = page.getSize();
              // pdf.js viewport scale vs page points
              return pdfDoc.getPage(it.page).then(function (pg) {
                var base = pg.getViewport({ scale: 1 });
                var fx = base.width / (cssW[it.page] || base.width); // css px -> page pts
                if (it.type === "text") {
                  var shaped = window.ArabicReshaper.reshape(it.text);
                  var hex = it.color;
                  var r = parseInt(hex.slice(1, 3), 16) / 255;
                  var g = parseInt(hex.slice(3, 5), 16) / 255;
                  var b = parseInt(hex.slice(5, 7), 16) / 255;
                  var xPts = it.x * fx;
                  var yPts = size.height - (it.y * fx) - it.fontSize; // baseline approx
                  var lines = shaped.split("\n");
                  lines.forEach(function (ln, li) {
                    page.drawText(ln, {
                      x: xPts,
                      y: yPts - li * it.fontSize * 1.3,
                      size: it.fontSize,
                      font: amiri,
                      color: PDFLib.rgb(r, g, b)
                    });
                  });
                } else {
                  return embedImage(doc, it.imgBytes, it.isPng ? "png" : "jpg").then(function (img) {
                    var wPts = it.w * fx;
                    var hPts = it.h * fx;
                    var xPts = it.x * fx;
                    var yPts = size.height - it.y * fx - hPts;
                    page.drawImage(img, { x: xPts, y: yPts, width: wPts, height: hPts });
                  });
                }
                done++;
                prog.set(10 + 75 * done / items.length, "أضيف " + done + " من " + items.length);
              });
            });
          });
          return chain;
        }).then(function () {
          prog.set(90, "جاري الحفظ…");
          return doc.save();
        }).then(function (bytes) {
          prog.done();
          downloadBlob(new Blob([bytes], { type: "application/pdf" }), baseName(info.file.name) + "-معدل.pdf");
          toast("تم الحفظ بنجاح ✓", "ok");
        }).catch(function (e) {
          console.error(e);
          toast("حدث خطأ أثناء الحفظ", "err");
        }).finally(function () { saveBtn.disabled = false; });
      };
    });
    c.appendChild(panel);
  }

  /* ---------- router ---------- */
  var homeView = $("#home-view");
  var toolView = $("#tool-view");
  var toolContainer = $("#tool-container");

  function showHome() {
    toolView.classList.add("hidden");
    homeView.classList.remove("hidden");
    toolContainer.innerHTML = "";
  }
  function showTool(id) {
    var t = tools.find(function (x) { return x.id === id; });
    if (!t) { showHome(); return; }
    homeView.classList.add("hidden");
    toolView.classList.remove("hidden");
    toolContainer.innerHTML = "";
    t.render(toolContainer);
    window.scrollTo({ top: 0 });
  }
  function route() {
    var h = location.hash.replace(/^#\/?/, "");
    if (!h) showHome(); else showTool(h);
  }
  window.addEventListener("hashchange", route);
  $("#back-btn").addEventListener("click", function () { location.hash = "#/"; });

  // build home grid
  var grid = $("#tools-grid");
  tools.forEach(function (t) {
    var card = el("div", "tool-card");
    var ic = el("div", "icon", t.icon);
    card.appendChild(ic);
    card.appendChild(el("h3", null, t.title));
    card.appendChild(el("p", null, t.desc));
    card.addEventListener("click", function () { location.hash = "#/" + t.id; });
    grid.appendChild(card);
  });

  // preview font for the text editor overlay
  var fontFace = new FontFace("AmiriPreview", "url(assets/Amiri-Regular.ttf)");
  fontFace.load().then(function (f) { document.fonts.add(f); }).catch(function () {});

  route();
})();
