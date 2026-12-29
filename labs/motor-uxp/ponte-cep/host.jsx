var TTMLAB = {
  dentro: function (pasta) {
    var p = app.project ? String(app.project.path).replace(/\\/g, "/").replace(/^\/\/\?\//, "").toLowerCase() : "";
    if (p.indexOf(pasta) !== 0) { throw new Error("projeto fora do laboratorio"); }
    app.enableQE();
  },
  indice: function (pasta) {
    try { TTMLAB.dentro(pasta); return String(qe.project.undoStackIndex()); } catch (e) { return "ERRO " + e.message; }
  },
  desfaz: function (pasta, n) {
    try {
      TTMLAB.dentro(pasta);
      for (var i = 0; i < n && i < 10; i++) { qe.project.undo(); }
      return String(qe.project.undoStackIndex());
    } catch (e) { return "ERRO " + e.message; }
  }
};
