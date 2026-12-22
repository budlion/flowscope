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
