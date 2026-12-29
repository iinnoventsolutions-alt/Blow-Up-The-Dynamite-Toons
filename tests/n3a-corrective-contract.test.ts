import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const drawing=readFileSync(new URL('../src/DrawingStage.tsx',import.meta.url),'utf8');
const pdf=readFileSync(new URL('../src/pdf-export.ts',import.meta.url),'utf8');
test('R1 layer eligibility changes cancel temporary drawing state before repaint',()=>{
 assert.match(drawing,/useLayoutEffect\(\(\)=>\{latestPanel.current=panel/);
 assert.match(drawing,/useLayoutEffect\(\(\)=>\{cancel\(\);const eligible/);
 assert.match(drawing,/const cancel=\(\)=>\{[^}]*clearDraft\(\);[^}]*redraw\(\);\};/);
 assert.match(drawing,/const clearDraft=\(\)=>\{\s*draft\.current=null;\s*draftLease\.current\?\.release\(\);\s*draftLease\.current=null;\s*\};/);
});
test('R1 asynchronous selection and commit reject obsolete panel state',()=>{
 assert.ok(drawing.includes('epoch!==selectionEpoch.current||latestPanel.current!==committed'));
 assert.ok(drawing.includes('latestPanel.current!==previousPanel'));
});
test('R2 transition slots require enabled transitions and adjacent exported endpoints',()=>{
 assert.ok(pdf.includes('s.transitions&&next&&project.transitions.find'));
 assert.ok(pdf.includes('t.fromId===entry.panel.id&&t.toId===next.panel.id'));
 assert.ok(pdf.includes('page.push({entry,sections:[],continued:false,transition})'));
 assert.ok(!pdf.includes('if(section.transition)'));
});
test('R2 dedicated transition rendering bypasses artwork and preserves limits',()=>{
 const start=pdf.indexOf('if(slot.transition)');
 const end=pdf.indexOf('const half=b.header.w/2;',start);
 assert.ok(start>=0&&end>start);
 const block=pdf.slice(start,end);
 assert.ok(block.includes('doc.rect(b.caption.x,b.caption.y,b.caption.w,b.caption.h)'));
 assert.ok(block.includes("doc.triangle(x,y,x+w,y,cx,cy,'F')"));
 assert.ok(block.includes('await yieldUI();continue;'));
 assert.ok(pdf.includes('>500'));
 assert.ok(pdf.includes('128*1024*1024'));
});
