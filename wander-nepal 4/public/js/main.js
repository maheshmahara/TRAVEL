"use strict";
(function () {
  var menuBtn = document.getElementById("menuBtn");
  var navLinks = document.getElementById("navLinks");
  if (menuBtn && navLinks) {
    menuBtn.addEventListener("click", function () {
      navLinks.classList.toggle("open");
    });
    navLinks.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        navLinks.classList.remove("open");
      });
    });
  }

  // Auto-hide flash message
  var flash = document.getElementById("flashMsg");
  if (flash) {
    setTimeout(function () {
      flash.style.transition = "opacity 0.4s";
      flash.style.opacity = "0";
      setTimeout(function () { flash.remove(); }, 450);
    }, 4000);
  }

  // Video modal
  var videoModal = document.getElementById("videoModal");
  var videoIframe = document.getElementById("videoIframe");

  function toEmbed(url) {
    var m = String(url).match(
      /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/
    );
    return m ? "https://www.youtube.com/embed/" + m[1] + "?autoplay=1" : null;
  }

  function openVideo(url) {
    var embed = toEmbed(url);
    if (!embed || !videoModal) return;
    videoIframe.src = embed;
    videoModal.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeVideo() {
    if (!videoModal) return;
    videoIframe.src = "";
    videoModal.classList.remove("open");
    document.body.style.overflow = "";
  }

  document.querySelectorAll(".js-play").forEach(function (btn) {
    btn.addEventListener("click", function () {
      openVideo(btn.getAttribute("data-video"));
    });
  });

  var closeBtn = document.getElementById("closeModal");
  if (closeBtn) closeBtn.addEventListener("click", closeVideo);
  if (videoModal) {
    videoModal.addEventListener("click", function (e) {
      if (e.target === videoModal) closeVideo();
    });
  }
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeVideo();
  });
})();
