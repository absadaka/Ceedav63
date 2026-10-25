import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { X } from "lucide-react";

export type DamageMark = { id: number; x: number; y: number; type: string; note: string; photoName?: string };

export function VehicleDiagram({ marks, onAdd, onRemove, onNote, onPhoto }: {
  marks: DamageMark[];
  onAdd: (x: number, y: number, type: string) => void;
  onRemove: (id: number) => void;
  onNote: (id: number, note: string) => void;
  onPhoto: (id: number, photoName: string) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [markType, setMarkType] = useState("Scratch");
  const locate = (event: MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const p = new DOMPoint(event.clientX, event.clientY);
    const point = p.matrixTransform(svgRef.current!.getScreenCTM()?.inverse());
    if (point) onAdd(Math.max(3,Math.min(97,point.x/6)),Math.max(4,Math.min(96,point.y/3.3)),markType);
  };
  const color = (type:string) => type==="Scratch"?"#168de0":type==="Dent"?"#e6a300":type==="Paint damage"?"#e34646":"#249452";
  return <div>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:8}}>
      <span style={{fontSize:10,color:"#737d8e"}}>Tap a location on the vehicle to add a condition mark.</span>
      <select aria-label="New damage mark type" className="checkin-select" value={markType} onChange={e=>setMarkType(e.target.value)} style={{width:135,height:30,padding:"4px 8px",fontSize:10}}>
        <option>Scratch</option><option>Dent</option><option>Paint damage</option><option>Other</option>
      </select>
    </div>
    <div className="checkin-condition-view" style={{padding:"8px 7px 2px"}}>
      <svg ref={svgRef} viewBox="0 0 600 330" role="img" aria-label="Clickable top, side and end views of a vehicle. Select a spot to record damage." onClick={locate} style={{width:"100%",height:"auto",display:"block",cursor:"crosshair"}}>
        <g fill="#fff" stroke="#7a8390" strokeWidth="2.4" strokeLinejoin="round">
          {/* left side elevation */}
          <path d="M20 76 Q31 64 62 59 L94 33 Q104 27 134 27 L213 27 Q235 30 257 51 L288 62 Q302 68 306 82 L303 99 Q297 107 281 107 L37 107 Q20 105 17 96Z"/>
          <path d="M75 59 L101 35 Q108 31 134 31 L156 31 L156 59Z M164 31 L210 31 Q228 34 247 55 L252 59 L164 59Z" fill="#f6f8fb"/>
          <path d="M158 61 L158 104 M257 62 L254 104 M30 84 L48 84 M271 82 L298 82"/>
          <circle cx="78" cy="104" r="18"/><circle cx="78" cy="104" r="8"/><circle cx="246" cy="104" r="18"/><circle cx="246" cy="104" r="8"/>
          {/* right side elevation */}
          <path d="M316 76 Q327 64 358 59 L390 33 Q400 27 430 27 L509 27 Q531 30 553 51 L584 62 Q598 68 602 82 L599 99 Q593 107 577 107 L333 107 Q316 105 313 96Z" transform="translate(-12 0)"/>
          <path d="M379 59 L405 35 Q412 31 438 31 L460 31 L460 59Z M468 31 L514 31 Q532 34 551 55 L556 59 L468 59Z" fill="#f6f8fb" transform="translate(-12 0)"/>
          <path d="M462 61 L462 104 M561 62 L558 104" transform="translate(-12 0)"/>
          <circle cx="362" cy="104" r="18"/><circle cx="362" cy="104" r="8"/><circle cx="530" cy="104" r="18"/><circle cx="530" cy="104" r="8"/>
          {/* front view */}
          <path d="M27 174 Q42 163 65 157 L85 134 Q92 128 107 128 L194 128 Q208 130 214 144 L229 162 Q239 167 240 181 L235 218 Q232 226 218 228 L48 228 Q31 226 26 216Z"/>
          <path d="M90 137 Q95 132 108 132 L193 132 Q202 134 208 146 L215 160 L78 160Z" fill="#f6f8fb"/>
          <path d="M48 175 L79 170 L79 181 L48 185 M184 170 L218 175 L218 185 L184 181" fill="#e9edf2"/>
          <path d="M92 187 L174 187 L165 206 L101 206Z" fill="#eef1f5"/><path d="M116 213 L150 213"/>
          <circle cx="69" cy="213" r="7"/><circle cx="199" cy="213" r="7"/>
          {/* rear */}
          <path d="M354 174 Q369 163 392 157 L412 134 Q419 128 434 128 L521 128 Q535 130 541 144 L556 162 Q566 167 567 181 L562 218 Q559 226 545 228 L375 228 Q358 226 353 216Z"/>
          <path d="M417 137 Q422 132 435 132 L520 132 Q529 134 535 146 L542 160 L405 160Z" fill="#f6f8fb"/>
          <path d="M376 175 L406 170 L406 181 L376 185 M511 170 L545 175 L545 185 L511 181" fill="#e9edf2"/>
          <rect x="431" y="189" width="60" height="16" rx="4" fill="#f4f6f8"/><path d="M444 213 L478 213"/>
          <circle cx="396" cy="213" r="7"/><circle cx="526" cy="213" r="7"/>
          {/* top view */}
          <path d="M281 263 Q283 250 293 245 L301 229 Q308 223 320 223 L343 227 L357 240 L359 300 L347 316 L319 321 Q305 320 299 313 L291 299 Q281 293 280 282Z" transform="translate(0 -8)"/>
          <path d="M300 254 L338 254 L341 287 L299 287Z M302 248 L311 232 L330 232 L339 248 M301 293 L340 293 L333 309 L310 309Z" fill="#f6f8fb" transform="translate(0 -8)"/>
          <path d="M293 266 L300 266 M340 266 L349 266" transform="translate(0 -8)"/>
        </g>
        {marks.map(mark=><g key={mark.id} onClick={e=>{e.stopPropagation();onRemove(mark.id)}} role="button" aria-label={`${mark.type} mark. Select to remove.`} style={{cursor:"pointer"}}>
          <circle cx={mark.x*6} cy={mark.y*3.3} r="9" fill={color(mark.type)} stroke="white" strokeWidth="2"/>
          <circle cx={mark.x*6} cy={mark.y*3.3} r="13" fill="transparent" stroke={color(mark.type)} strokeWidth="1" opacity=".45"/>
        </g>)}
      </svg>
    </div>
    <div style={{display:"flex",flexWrap:"wrap",gap:"8px 16px",padding:"8px 4px",fontSize:10,color:"#596476"}}>
      {[["#168de0","Scratch"],["#e6a300","Dent"],["#e34646","Paint damage"],["#249452","Other"]].map(([c,l])=><span key={l} style={{display:"inline-flex",alignItems:"center",gap:5}}><i style={{width:8,height:8,borderRadius:"50%",background:c}}/>{l}</span>)}
      <span style={{marginLeft:"auto",color:"#848d9c"}}>Select a mark to remove</span>
    </div>
    {marks.length>0&&<div style={{display:"grid",gap:7,marginTop:4}}>
      {marks.map((mark,index)=><div key={mark.id} style={{display:"grid",gridTemplateColumns:"auto 1fr auto",alignItems:"center",gap:7,border:"1px solid #ebedf1",borderRadius:7,padding:"6px 8px"}}>
        <span style={{fontSize:10,fontWeight:700,color:color(mark.type)}}>{index+1}. {mark.type}</span>
        <div style={{minWidth:0}}>
          <input aria-label={`Note for damage mark ${index+1}`} className="checkin-input" style={{height:29,fontSize:10}} placeholder="Add a note about this mark (optional)" value={mark.note} onChange={e=>onNote(mark.id,e.target.value)}/>
          <input type="file" id={`damage-photo-${mark.id}`} accept="image/*" aria-label={`Photo for damage mark ${index+1}`} style={{display:"none"}} onChange={e=>{const file=e.target.files?.[0];if(file)onPhoto(mark.id,file.name)}}/>
          <label htmlFor={`damage-photo-${mark.id}`} style={{display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:9,color:"#5264d6",marginTop:4}}>{mark.photoName||"Add optional photo"}</label>
        </div>
        <button type="button" aria-label={`Remove damage mark ${index+1}`} onClick={()=>onRemove(mark.id)} style={{border:0,background:"transparent",color:"#7a8390",padding:4}}><X size={13}/></button>
      </div>)}
    </div>}
  </div>;
}

export function SignaturePad({ typed, onTyped, onHasSignature }: { typed: boolean; onTyped: (value:string)=>void; onHasSignature: (value:boolean)=>void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [typedName, setTypedName] = useState("");
  const pos = (e:PointerEvent<HTMLCanvasElement>) => {
    const c=canvasRef.current!,r=c.getBoundingClientRect();
    return {x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};
  };
  const start=(e:PointerEvent<HTMLCanvasElement>)=>{const c=canvasRef.current!,ctx=c.getContext("2d");if(!ctx)return;c.setPointerCapture(e.pointerId);drawing.current=true;const p=pos(e);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineWidth=2.5;ctx.lineCap="round";ctx.lineJoin="round";ctx.strokeStyle="#192133";};
  const move=(e:PointerEvent<HTMLCanvasElement>)=>{if(!drawing.current)return;const ctx=canvasRef.current?.getContext("2d");if(!ctx)return;const p=pos(e);ctx.lineTo(p.x,p.y);ctx.stroke();onHasSignature(true);};
  const clear=()=>{const c=canvasRef.current,ctx=c?.getContext("2d");if(c&&ctx)ctx.clearRect(0,0,c.width,c.height);setTypedName("");onTyped("");onHasSignature(false);};
  return <div>
    {typed?<div style={{padding:"8px 0"}}>
      <label className="checkin-label">Type customer name</label>
      <input className="checkin-input" aria-label="Typed customer signature" value={typedName} placeholder="Enter name as signature" onChange={e=>{setTypedName(e.target.value);onTyped(e.target.value);onHasSignature(!!e.target.value.trim())}}/>
      <p style={{fontSize:10,color:"#9098a5",margin:"5px 0 0"}}>Typing a name represents a signature entry in this preview.</p>
    </div>:<canvas ref={canvasRef} width={900} height={190} aria-label="Draw customer signature in this area" onPointerDown={start} onPointerMove={move} onPointerUp={()=>{drawing.current=false}} onPointerCancel={()=>{drawing.current=false}} style={{width:"100%",height:96,display:"block",background:"#fff",border:"1px solid #e5e8ed",borderRadius:7,touchAction:"none",cursor:"crosshair"}}/>}
    <button type="button" className="checkin-outline" onClick={clear} style={{padding:"5px 8px",fontSize:10,marginTop:7}}>Clear signature</button>
  </div>;
}
