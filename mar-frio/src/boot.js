/* boot.js — script clássico: diálogos e fallback funcionam mesmo se o WebGL ou a CDN falharem. */
(function () {
  window.mostrarFallback = function (motivo) {
    document.documentElement.classList.add('sem-3d');
    var el = document.getElementById('fallback');
    if (el) { el.hidden = false; document.getElementById('fallback-motivo').textContent = motivo; }
  };
  document.addEventListener('click', function (e) {
    var abre = e.target.closest('[data-abre]');
    if (abre) document.getElementById(abre.dataset.abre).showModal();
    var fecha = e.target.closest('[data-fecha]');
    if (fecha) fecha.closest('dialog').close();
    if (e.target.tagName === 'DIALOG') e.target.close(); // clique no fundo
  });
})();
