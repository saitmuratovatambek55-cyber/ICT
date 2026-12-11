// Asman Cinema — small UI helpers
(function () {
  // Mobile nav toggle
  const toggle = document.getElementById('navToggle');
  const nav = document.getElementById('navLinks');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      const open = nav.classList.toggle('open');
      toggle.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    // Close on link click (mobile)
    nav.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', () => {
        nav.classList.remove('open');
        toggle.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // Auto-hide flash-like notice bars? none for now.

  // Format card number input (spaces every 4 digits)
  const cardNumberInput = document.getElementById('cardNumber');
  if (cardNumberInput) {
    cardNumberInput.addEventListener('input', function (e) {
      let digits = e.target.value.replace(/\D/g, '').slice(0, 16);
      e.target.value = digits.replace(/(.{4})/g, '$1 ').trim();
      const preview = document.getElementById('cardPreviewNumber');
      if (preview) {
        const padded = (digits + '••••••••••••••••').slice(0, 16);
        preview.textContent = padded.replace(/(.{4})/g, '$1 ').trim();
      }
    });
  }

  const cardNameInput = document.getElementById('cardName');
  if (cardNameInput) {
    cardNameInput.addEventListener('input', function (e) {
      const preview = document.getElementById('cardPreviewName');
      if (preview) preview.textContent = e.target.value.trim() || 'YOUR NAME';
    });
  }

  const expiryInput = document.getElementById('expiry');
  if (expiryInput) {
    expiryInput.addEventListener('input', function (e) {
      let v = e.target.value.replace(/\D/g, '').slice(0, 4);
      if (v.length >= 3) v = v.slice(0, 2) + '/' + v.slice(2);
      e.target.value = v;
      const preview = document.getElementById('cardPreviewExpiry');
      if (preview) preview.textContent = v || 'MM/YY';
    });
  }
})();

// Fallback for broken poster images
document.addEventListener('error', function (e) {
  const el = e.target;
  if (el && el.tagName === 'IMG' && (el.classList.contains('movie-poster') || el.classList.contains('ticket-poster') || el.classList.contains('summary-poster') || el.classList.contains('movie-detail-poster') || el.closest('.t-poster'))) {
    el.style.display = 'none';
    const parent = el.closest('.movie-poster-wrap') || el.closest('.t-poster') || el.parentElement;
    if (parent && !parent.querySelector('.poster-fallback')) {
      const fallback = document.createElement('div');
      fallback.className = 'poster-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      fallback.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(160deg,#2a2520 0%,#14171c 100%);color:#8a7a5a;font-family:Georgia,serif;font-size:28px;';
      fallback.textContent = '✦';
      // Make sure parent is positioned
      const pos = window.getComputedStyle(parent).position;
      if (pos === 'static') parent.style.position = 'relative';
      parent.appendChild(fallback);
    }
  }
}, true);
