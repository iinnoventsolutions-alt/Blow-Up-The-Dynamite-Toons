import { bounds, hitStroke } from './artwork.ts';
import type { Point, Stroke } from './model.ts';
// Rectangle selection uses the existing artwork hit geometry, with segment
// clipping for crossings that do not contain a sampled vertex.
export function intersectsMarquee(s:Stroke,a:Point,b:Point):boolean {
 const x=Math.min(a[0],b[0]),y=Math.min(a[1],b[1]),r=Math.max(a[0],b[0]),t=Math.max(a[1],b[1]),box=bounds(s);
 if(s.tool==='eraser'||box.x>r||box.x+box.width<x||box.y>t||box.y+box.height<y)return false;
 const inside=(p:Point)=>p[0]>=x&&p[0]<=r&&p[1]>=y&&p[1]<=t;
 const segment=(p:Point,q:Point,pad=0)=>{let lo=0,hi=1;for(const [v,d,min,max] of [[p[0],q[0]-p[0],x-pad,r+pad],[p[1],q[1]-p[1],y-pad,t+pad]]){if(!d){if(v<min||v>max)return false;continue;}const u=(min-v)/d,w=(max-v)/d;lo=Math.max(lo,Math.min(u,w));hi=Math.min(hi,Math.max(u,w));if(lo>hi)return false;}return true;};
 if(s.tool==='text'||s.tool==='image')return true;
 const corners=[[x,y],[r,y],[r,t],[x,t]];
 if(corners.some(([px,py])=>hitStroke(s,px,py,0)))return true;
 const paths:Point[][]=s.contours|| (s.outline?[s.outline]:s.tool==='shape'&&s.shape!=='line'? [s.shape==='ellipse'?Array.from({length:96},(_,i):Point=>{const [p,q]=s.points,angle=i*Math.PI/48;return [(p[0]+q[0])/2+Math.abs(q[0]-p[0])/2*Math.cos(angle),(p[1]+q[1])/2+Math.abs(q[1]-p[1])/2*Math.sin(angle),1];}):[s.points[0],[s.points[1][0],s.points[0][1],1],s.points[1],[s.points[0][0],s.points[1][1],1]]]:[s.points]);
 const closed=!!s.contours||!!s.outline||(s.tool==='shape'&&s.shape!=='line');
 return paths.some(path=>path.some((p,i)=>inside(p)||segment(p,path[i+1]||(closed?path[0]:p),s.contours?0:s.size*Math.max(p[2],path[i+1]?.[2]||0)/2)));
}
