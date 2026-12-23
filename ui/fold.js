// One canvas, one playback clock. Native geometry is viewport-relative in
// CSS pixels. A wide screen by itself is never evidence of a hinge.
(() => {
  const board = document.querySelector("main");
  const canvas = board?.querySelector("#space");
  const dock = board?.querySelector("#dock");
  if (!canvas || !dock || window.flowSetFold) return;
  let feature, frame = 0, last, autoDock = false, pointer;
  const touch = matchMedia("(pointer: coarse)");

  function segments() {
    const areas = window.viewport?.segments || window.visualViewport?.segments;
    if (areas?.length !== 2) return null;
    const [a,b] = [...areas].sort((a,b) => a.top-b.top || a.left-b.left);
    if (a.right <= b.left)
      return {axis:"vertical", x:a.right, width:b.left-a.right};
    if (a.bottom <= b.top)
      return {axis:"horizontal", y:a.bottom, height:b.top-a.bottom};
    return null;
  }

  function apply() {
    frame = 0;
    const fold = feature === undefined ? segments() : feature;
    const w = document.documentElement.clientWidth, h = document.documentElement.clientHeight;
    const book = fold?.axis === "vertical";
    const start = book ? fold?.x : fold?.y;
    const gap = book ? fold?.width : fold?.height;
    const end = start + gap;
    const valid = (book || fold?.axis === "horizontal") && Number.isFinite(start) &&
      Number.isFinite(gap) && gap >= 0 && start > 0 && end < (book ? w : h);
    const mobile = feature !== undefined || valid || touch.matches;
    const posture = valid ? (book ? "book" : "table") : "";
    const key = [mobile,w,h,posture,valid && start,valid && gap].join("/");
    if (key === last) return;
    const initial = last === undefined;
    last = key;
    if (!mobile && !board.hasAttribute("data-map")) return;
    const old = board.dataset.fold;
    board.toggleAttribute("data-map", mobile);
    if (valid) {
      // Controls avoid the fold. The map underneath always spans the screen.
      const near = Math.floor(start)-8, far = Math.ceil(end)+8;
      const bounds = book ? [near,h,far,0,w-far,h] : [w,near,0,far,w,h-far];
      ["pane-w","pane-h","control-x","control-y","control-w","control-h"]
        .forEach((name,i) => board.style.setProperty("--"+name,bounds[i]+"px"));
      board.dataset.fold = posture;
      board.mapHinge = {book, near, far};
    } else {
      delete board.dataset.fold;
      board.mapHinge = null;
    }
    // Default to a clear map. Only tabletop automatically opens activity.
    if (old !== posture || initial) {
      if (autoDock || (initial && mobile && dock.dataset.explicit !== "yes")) {
        if (!dock.hidden) board.querySelector("#toggle")?.click();
        autoDock = false;
      }
      if (posture === "table" && dock.hidden && h-end >= 220) {
        board.querySelector("#toggle")?.click();
        autoDock = true;
      }
    }
    board.dispatchEvent(new Event("maplayout"));
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(apply);
  }
  window.flowSetFold = geometry => { feature = geometry ?? null; schedule(); };
  window.addEventListener("resize", schedule, {passive:true});
  window.addEventListener("pageshow", schedule);
  canvas.addEventListener("pointerdown", e => {
    if (e.isPrimary && board.hasAttribute("data-map")) pointer = [e.pointerId,e.clientX,e.clientY];
  });
  canvas.addEventListener("pointermove", e => {
    if (e.pointerId !== pointer?.[0] || board.classList.contains("mapPan")) return;
    if (Math.hypot(e.clientX-pointer[1], e.clientY-pointer[2]) > 5) board.classList.add("mapPan");
  });
  function stop(e) {
    if (e.pointerId !== pointer?.[0]) return;
    pointer = null;
    board.classList.remove("mapPan");
  }
  for (const type of ["pointerup","pointercancel","lostpointercapture"]) canvas.addEventListener(type, stop);
  schedule();
})();
