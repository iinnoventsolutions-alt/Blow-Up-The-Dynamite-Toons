import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intersectsMarquee } from '../src/marquee-selection.ts';
import type { Point, Stroke } from '../src/model.ts';
const p=(x:number,y:number):Point=>[x,y,1];
const line:Stroke={id:'line',tool:'pencil',color:'#000000',size:2,points:[p(0,100),p(100,0)]};
test('CP.2 crossing segment selected in all four drag directions',()=>{
 for(const [a,b] of [[p(40,40),p(60,60)],[p(60,60),p(40,40)],[p(40,60),p(60,40)],[p(60,40),p(40,60)]])assert.equal(intersectsMarquee(line,a,b),true);
});
test('CP.2 overlapping bounds alone do not select diagonal',()=>assert.equal(intersectsMarquee(line,p(10,10),p(20,20)),false));
test('CP.2 distant marquee excludes artwork',()=>assert.equal(intersectsMarquee(line,p(200,200),p(220,220)),false));
test('CP.2 full containment selects artwork',()=>assert.equal(intersectsMarquee(line,p(-10,-10),p(110,110)),true));
test('CP.2 eraser excluded',()=>assert.equal(intersectsMarquee({...line,tool:'eraser'},p(-10,-10),p(110,110)),false));
test('CP.2 contour edge crossing',()=>assert.equal(intersectsMarquee({...line,tool:'brush',contours:[[p(0,0),p(100,0),p(100,10),p(0,10)]]},p(40,-5),p(60,5)),true));
test('CP.2 unfilled ellipse interior excluded',()=>assert.equal(intersectsMarquee({...line,tool:'shape',shape:'ellipse',points:[p(0,0),p(100,100)]},p(45,45),p(55,55)),false));
test('CP.2 filled ellipse interior included',()=>assert.equal(intersectsMarquee({...line,tool:'shape',shape:'ellipse',fill:'#000000',points:[p(0,0),p(100,100)]},p(45,45),p(55,55)),true));
test('CP.2 embedded image partial bounds selected',()=>assert.equal(intersectsMarquee({...line,tool:'image',points:[p(0,0),p(100,100)]},p(90,90),p(110,110)),true));
