export function demoRows(){
 const departments=['Extrusion','Printing','Converting'],products=['Barrier film','Lamination film','Shrink film','Industrial film'];
 return Array.from({length:24},(_,i)=>{const planned=2400+(i%6)*400,completed=Math.round(planned*(.58+(i%7)*.065));return {key:`JOB-${41001+i}`,department:departments[i%3],shift:i%2?'Night':'Day',line:`Line ${String(1+i%8).padStart(2,'0')}`,product:products[i%4],status:i%5===0?'At risk':i%4===0?'Complete':'Running',planned,completed,scrap:20+(i*13)%100};});
}
export function totals(rows){return rows.reduce((a,r)=>({count:a.count+1,planned:a.planned+Number(r.planned),completed:a.completed+Number(r.completed),scrap:a.scrap+Number(r.scrap)}),{count:0,planned:0,completed:0,scrap:0});}
export function buckets(rows,field='department'){return [...new Set(rows.map(r=>r[field]))].sort().map(label=>({label,...totals(rows.filter(r=>r[field]===label))}));}
export function normalized(rows){return rows.map(r=>({...r,attainment:r.planned?Math.round(100*r.completed/r.planned):0}));}
