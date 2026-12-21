let primary;
function startLocal() {
  const all =
    location.hash === "#overview" ||
    (!location.hash &&
      (document.querySelector("main").dataset.hosted ||
        window.demo ||
        navigator.userAgent.includes("FlowScopeMac")));
  primary = mountBoard(all ? "@all:" : "");
  primary.start();
}
/*BOOT*/ startLocal();
