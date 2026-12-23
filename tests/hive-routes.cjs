const assert = require('node:assert/strict');
const fs = require('node:fs');
const canvas = fs.readFileSync('ui/console.js','utf8');
const flow = fs.readFileSync('ui/flow.js','utf8');
const {gutterRoute, point} = new Function(
  flow.slice(flow.indexOf('function bezierPoint('), flow.indexOf('\n}',flow.indexOf('function bezierPoint(')) + 2)
  + canvas.slice(canvas.indexOf('function hiveSeam('),canvas.indexOf('function dot('))
  + ';const overviewRadius = 50; return {gutterRoute, point}'
)();
for (const compact of [false,true]) {
  const pitch = 188 * (compact ? .6 : 1);
  const node = (q,r) => ({hiveQ:q,hiveR:r,depth:q||r?1:0,px:pitch*(q+r/2),py:pitch*Math.sqrt(3)*r/2});
  const start = node(0,0);
  const cells=[];
  for(let q=-7;q<=7;q++) for(let r=-7;r<=7;r++) {
    const k=Math.max(Math.abs(q),Math.abs(r),Math.abs(q+r));
    if (k && k<=7) cells.push(node(q,r));
  }
  for(const end of cells) {
    const p=gutterRoute(start,end,compact);
    if (Math.hypot(end.px,end.py)<pitch*1.1) {
      assert.equal(p,null);
      continue;
    }
    assert.ok(p && p.length<=6*16+2);
    const n = (p.length-2)/6*6;
    for(let i=0;i<=n;i++) {
      const [x,y]=point(p,i/n);
      assert.ok(Number.isFinite(x+y));
      for (const other of cells) {
        if (other===end) continue;
        const dx=x-other.px,dy=y-other.py;
        if (dx*dx+dy*dy < (compact?51:84)**2)
          assert.fail('Edge overlaps the face of an unrelated agent');
      }
    }
  }
  const b=node(2,0);
  assert.ok(point(gutterRoute(start,b,compact),.5)[1]>0);
  assert.ok(point(gutterRoute(b,start,compact),.5)[1]<0);
}
console.log('Bidirectional gutter paths clear other cell faces in both fixed layouts');

// Record the drawing commands exactly, including both ends of each curve.
class Trace {
  constructor() { this.points = []; }
  moveTo(...xy) { this.points.push(...xy); }
  bezierCurveTo(...curve) { this.points.push(...curve); }
}
let compact = false;
const {settledCorridor, corridors, beginCorridorFrame} = new Function('Path2D', 'overview',
  canvas.slice(canvas.indexOf('function hiveSeam('),canvas.indexOf('function dot('))
  + canvas.slice(canvas.indexOf('const corridors ='),canvas.indexOf('function paint('))
  + ';const overviewRadius = 50; return {settledCorridor, corridors, beginCorridorFrame}'
)(Trace, () => compact);
const a = {dense:true, px:0, py:0, hiveQ:0, hiveR:0};
const b = {dense:true, px:564, py:0, hiveQ:3, hiveR:0, depth:1};
const first = settledCorridor(a, b, false);
const edge = {};
assert.equal(settledCorridor(a, b, false, edge), first);
const memo = edge.corridorKey;
assert.equal(settledCorridor(a, b, false, edge), first);
assert.equal(edge.corridorKey, memo);
assert.deepEqual(first.path.points, gutterRoute(a, b, false));
assert.equal(first, settledCorridor({...a}, {...b}, false));
for (const start of [{...a, px:1}, {...a, hiveR:1}, {...a, cli:true}]) {
  const changed = settledCorridor(start, b, false);
  assert.notEqual(first, changed);
  assert.equal(settledCorridor(start, b, false, edge), changed);
  assert.deepEqual(changed.path.points, gutterRoute(start, b, false));
}
compact = true;
assert.deepEqual(settledCorridor(a,b,true).path.points, gutterRoute(a,b,true));
const far = {...b, hiveQ:90, px:90*188};
assert.notEqual(settledCorridor(a,far,true), settledCorridor(a,far,true));
for (let i=1; i<=1100; i++) settledCorridor({...a, py:i}, {...b, py:i}, true);
assert.equal(corridors.size, 1024);
compact = false;
assert.notEqual(first, settledCorridor(a, b, false));
assert.notEqual(first, settledCorridor(a, b, false, edge));
// More routes than slots must not evict an entire frame every time.
corridors.clear();
function pass() {
  beginCorridorFrame();
  return Array.from({length:1200}, (_,py) => settledCorridor({...a,py}, {...b,py}, false));
}
const cold = pass(), warm = pass();
assert.equal(warm.filter((route,i) => cold[i] === route).length, 1024);
assert.equal(corridors.size,1024);
for (let i=0;i<warm.length;i++) assert.deepEqual(cold[i].path.points, warm[i].path.points);
