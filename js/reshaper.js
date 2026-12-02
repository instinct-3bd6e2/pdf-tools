/*
 * Minimal Arabic reshaper for canvas/PDF text drawing with libraries that
 * do not perform OpenType shaping (pdf-lib draws glyphs one-to-one).
 * Converts Arabic letters to their Presentation Forms-B equivalents and
 * reverses runs for right-to-left display. Handles lam-alef ligatures and
 * keeps combining marks attached to their base letter.
 */
(function (global) {
  "use strict";

  // base char code -> [isolated, final, initial, medial] (final/initial/medial may be null for right-joining-only letters)
  var FORMS = {
    0x0621: [0xfe80, null, null, null],       // hamza (non-joining)
    0x0622: [0xfe81, 0xfe82, null, null],     // alef madda
    0x0623: [0xfe83, 0xfe84, null, null],     // alef hamza above
    0x0624: [0xfe85, 0xfe86, null, null],     // waw hamza
    0x0625: [0xfe87, 0xfe88, null, null],     // alef hamza below
    0x0626: [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c], // yeh hamza
    0x0627: [0xfe8d, 0xfe8e, null, null],     // alef
    0x0628: [0xfe8f, 0xfe90, 0xfe91, 0xfe92], // beh
    0x0629: [0xfe93, 0xfe94, null, null],     // teh marbuta
    0x062a: [0xfe95, 0xfe96, 0xfe97, 0xfe98], // teh
    0x062b: [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c], // theh
    0x062c: [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0], // jeem
    0x062d: [0xfea1, 0xfea2, 0xfea3, 0xfea4], // hah
    0x062e: [0xfea5, 0xfea6, 0xfea7, 0xfea8], // khah
    0x062f: [0xfea9, 0xfeaa, null, null],     // dal
    0x0630: [0xfeab, 0xfeac, null, null],     // thal
    0x0631: [0xfead, 0xfeae, null, null],     // reh
    0x0632: [0xfeaf, 0xfeb0, null, null],     // zain
    0x0633: [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4], // seen
    0x0634: [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8], // sheen
    0x0635: [0xfeb9, 0xfeba, 0xfebb, 0xfebc], // sad
    0x0636: [0xfebd, 0xfebe, 0xfebf, 0xfec0], // dad
    0x0637: [0xfec1, 0xfec2, 0xfec3, 0xfec4], // tah
    0x0638: [0xfec5, 0xfec6, 0xfec7, 0xfec8], // zah
    0x0639: [0xfec9, 0xfeca, 0xfecb, 0xfecc], // ain
    0x063a: [0xfecd, 0xfece, 0xfecf, 0xfed0], // ghain
    0x0640: [0x0640, 0x0640, 0x0640, 0x0640], // tatweel
    0x0641: [0xfed1, 0xfed2, 0xfed3, 0xfed4], // feh
    0x0642: [0xfed5, 0xfed6, 0xfed7, 0xfed8], // qaf
    0x0643: [0xfed9, 0xfeda, 0xfedb, 0xfedc], // kaf
    0x0644: [0xfedd, 0xfede, 0xfedf, 0xfee0], // lam
    0x0645: [0xfee1, 0xfee2, 0xfee3, 0xfee4], // meem
    0x0646: [0xfee5, 0xfee6, 0xfee7, 0xfee8], // noon
    0x0647: [0xfee9, 0xfeea, 0xfeeb, 0xfeec], // heh
    0x0648: [0xfeed, 0xfeee, null, null],     // waw
    0x0649: [0xfeef, 0xfef0, null, null],     // alef maksura
    0x064a: [0xfef1, 0xfef2, 0xfef3, 0xfef4], // yeh
    0x067e: [0xfb56, 0xfb57, 0xfb58, 0xfb59], // peh
    0x0686: [0xfb7a, 0xfb7b, 0xfb7c, 0xfb7d], // tcheh
    0x06a4: [0xfb6a, 0xfb6b, 0xfb6c, 0xfb6d], // veh
    0x06af: [0xfb92, 0xfb93, 0xfb94, 0xfb95]  // gaf
  };

  // lam-alef ligatures: alef variant -> [isolated, final]
  var LAM_ALEF = {
    0x0622: [0xfef5, 0xfef6],
    0x0623: [0xfef7, 0xfef8],
    0x0625: [0xfef9, 0xfefa],
    0x0627: [0xfefb, 0xfefc]
  };

  function isArabicLetter(code) { return !!FORMS[code]; }
  function isDiacritic(code) { return (code >= 0x064b && code <= 0x0652) || code === 0x0670 || (code >= 0x06d6 && code <= 0x06ed); }
  function canJoinAfter(code) { var f = FORMS[code]; return !!(f && f[2] !== null); }

  function shapeArabicRun(run, keepLogical) {
    // returns shaped string in visual (reversed) order
    var chars = [];
    for (var i = 0; i < run.length; i++) chars.push(run.codePointAt(i));
    var n = chars.length;
    var out = [];

    for (var i = 0; i < n; i++) {
      var code = chars[i];
      if (isDiacritic(code)) { out.push(code); continue; }
      if (!isArabicLetter(code)) { out.push(code); continue; }

      // find previous real letter (skip diacritics)
      var j = i - 1;
      while (j >= 0 && isDiacritic(chars[j])) j--;
      var prevJoins = j >= 0 && canJoinAfter(chars[j]);

      // lam-alef ligature
      if (code === 0x0644 && i + 1 < n && LAM_ALEF[chars[i + 1]]) {
        var lig = LAM_ALEF[chars[i + 1]];
        out.push(prevJoins ? lig[1] : lig[0]);
        i++; // consume the alef
        continue;
      }

      // next real char
      var k = i + 1;
      while (k < n && isDiacritic(chars[k])) k++;
      var nextJoins = k < n && isArabicLetter(chars[k]) && canJoinAfter(code);

      var forms = FORMS[code];
      var shaped;
      if (prevJoins && nextJoins) shaped = forms[3];
      else if (prevJoins) shaped = forms[1];
      else if (nextJoins) shaped = forms[2];
      else shaped = forms[0];
      out.push(shaped == null ? code : shaped);
    }

    // reverse in units of [base + trailing diacritics]
    var units = [];
    var cur = [];
    for (var i = 0; i < out.length; i++) {
      var code = out[i];
      if (isDiacritic(code)) { cur.push(code); }
      else {
        if (cur.length) units.push(cur);
        cur = [code];
      }
    }
    if (cur.length) units.push(cur);
    if (!keepLogical) units.reverse();
    var res = "";
    for (var i = 0; i < units.length; i++) {
      for (var m = 0; m < units[i].length; m++) res += String.fromCodePoint(units[i][m]);
    }
    return res;
  }

  var AR_RANGE = /[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufeff]/;

  function reshape(text) {
    if (!text) return text;
    if (!AR_RANGE.test(text)) return text;
    // word-level bidi: shape each word, keep non-arabic words as-is,
    // emit words in reverse order joined by single spaces
    var words = text.split(/\s+/).filter(function (w) { return w.length; });
    var shaped = words.map(function (w) {
      return AR_RANGE.test(w) ? shapeArabicRun(w) : w;
    });
    shaped.reverse();
    return shaped.join(" ");
  }

  // Lay a line out as visual-order words (left to right) for drawing word by word.
  // Paragraph direction follows the first strong character, like the browser preview.
  function layoutLine(line) {
    var words = line.split(/\s+/).filter(function (w) { return w.length; });
    if (!words.length) return [];
    var isAr = words.map(function (w) { return AR_RANGE.test(w); });
    var firstStrong = null;
    for (var i = 0; i < line.length && firstStrong === null; i++) {
      var ch = line[i];
      if (AR_RANGE.test(ch)) firstStrong = "rtl";
      else if (/[A-Za-z]/.test(ch)) firstStrong = "ltr";
    }
    var rtl = firstStrong === "rtl";
    var segs = [];
    words.forEach(function (w, k) {
      // numbers/punctuation-only words join the previous segment
      var ar = isAr[k];
      var onlyNeutral = !AR_RANGE.test(w) && !/[A-Za-z]/.test(w);
      var last = segs[segs.length - 1];
      if (last && (last.ar === ar || onlyNeutral)) last.w.push(ar ? shapeArabicRun(w, true) : w);
      else segs.push({ ar: ar, w: [ar ? shapeArabicRun(w, true) : w] });
    });
    segs.forEach(function (sg) { if (sg.ar) sg.w.reverse(); });
    if (rtl) segs.reverse();
    var out = [];
    segs.forEach(function (sg) { out = out.concat(sg.w); });
    return out;
  }

  global.ArabicReshaper = { reshape: reshape, layoutLine: layoutLine };
})(window);
