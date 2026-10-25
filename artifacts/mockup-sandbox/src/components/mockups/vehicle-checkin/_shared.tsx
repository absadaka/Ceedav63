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
    if (point) onAdd(Math.max(3,Math.min(97,point.x/9.8)),Math.max(4,Math.min(96,point.y/5)),markType);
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
      <svg ref={svgRef} viewBox="0 0 980 500" role="img" aria-label="Vehicle condition views: left side, front, right side, rear and top. Select a position to mark existing damage." onClick={locate} style={{width:"100%",height:"auto",display:"block",cursor:"crosshair"}}>
        <defs>
          <linearGradient id="vehicle-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e4edf4"/><stop offset="1" stopColor="#f7fafc"/></linearGradient>
          <linearGradient id="vehicle-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff"/><stop offset="1" stopColor="#f0f3f6"/></linearGradient>
          <filter id="vehicle-shadow" x="-.2" y="-.3" width="1.4" height="1.8"><feGaussianBlur stdDeviation="3"/></filter>
        </defs>
        <g fill="none" stroke="#eef0f3" strokeWidth="1">
          <path d="M440 28V466M548 28V466M20 226H960"/>
        </g>
        <g fontFamily="DM Sans, sans-serif" fontSize="11" fontWeight="700" letterSpacing="1.2" fill="#8791a0">
          <text x="28" y="24">LEFT SIDE</text><text x="468" y="24">FRONT</text><text x="564" y="24">RIGHT SIDE</text>
          <text x="471" y="249">REAR</text><text x="285" y="249">TOP VIEW</text>
        </g>
        {/* Left / right SUV side profiles: consistent proportions, body glass and panel seams. */}
        <g transform="translate(24 40)">
          <ellipse cx="198" cy="132" rx="176" ry="8" fill="#1c2c4410" filter="url(#vehicle-shadow)" stroke="none"/>
          <path d="M9 99 Q17 83 43 77 L70 67 L101 37 Q112 25 137 23 L248 23 Q271 24 290 43 L325 72 L365 80 Q380 86 385 101 L382 116 Q378 126 362 128 L32 128 Q15 126 10 116Z" fill="url(#vehicle-body)" stroke="#566273" strokeWidth="2.2" strokeLinejoin="round"/>
          <path d="M81 67 L108 39 Q117 30 139 29 L179 29 L179 67Z M187 29 L245 29 Q264 30 280 48 L297 67Z" fill="url(#vehicle-glass)" stroke="#7a8796" strokeWidth="1.5"/>
          <path d="M179 30V117 M300 68V115 M75 70L76 114 M43 78L57 83 M329 74L347 80" fill="none" stroke="#7b8794" strokeWidth="1.4"/>
          <path d="M195 79h33m-18 0v36m-62-35h32m-18 0v35" stroke="#d2d8df" strokeWidth="1"/>
          <path d="M138 82h15m72 0h15" stroke="#465367" strokeWidth="2.4" strokeLinecap="round"/>
          <path d="M11 97L38 93l3 7-29 5m343-24 22 5-1 7-23-4" fill="#eaf0f4" stroke="#788493" strokeWidth="1"/>
          <path d="M48 126a29 29 0 0 1 58 0m200 0a29 29 0 0 1 58 0" fill="none" stroke="#566273" strokeWidth="2.1"/>
          <g fill="#354050" stroke="#566273" strokeWidth="1.5"><circle cx="77" cy="126" r="23"/><circle cx="77" cy="126" r="13" fill="#e2e7ec"/><circle cx="77" cy="126" r="4" fill="#8a95a2"/><circle cx="335" cy="126" r="23"/><circle cx="335" cy="126" r="13" fill="#e2e7ec"/><circle cx="335" cy="126" r="4" fill="#8a95a2"/></g>
          <path d="M119 117H285M112 121H291" stroke="#c9d0d8" strokeWidth="1"/>
          <path d="M27 112h20m316 0h12" stroke="#687486" strokeWidth="3" strokeLinecap="round"/>
        </g>
        <g transform="translate(975 40) scale(-1 1)">
          <ellipse cx="198" cy="132" rx="176" ry="8" fill="#1c2c4410" filter="url(#vehicle-shadow)" stroke="none"/>
          <path d="M9 99 Q17 83 43 77 L70 67 L101 37 Q112 25 137 23 L248 23 Q271 24 290 43 L325 72 L365 80 Q380 86 385 101 L382 116 Q378 126 362 128 L32 128 Q15 126 10 116Z" fill="url(#vehicle-body)" stroke="#566273" strokeWidth="2.2" strokeLinejoin="round"/>
          <path d="M81 67 L108 39 Q117 30 139 29 L179 29 L179 67Z M187 29 L245 29 Q264 30 280 48 L297 67Z" fill="url(#vehicle-glass)" stroke="#7a8796" strokeWidth="1.5"/>
          <path d="M179 30V117 M300 68V115 M75 70V114 M43 78L57 83 M329 74L347 80" fill="none" stroke="#7b8794" strokeWidth="1.4"/>
          <path d="M195 79h33m-18 0v36m-62-35h32m-18 0v35" stroke="#d2d8df" strokeWidth="1"/>
          <path d="M138 82h15m72 0h15" stroke="#465367" strokeWidth="2.4" strokeLinecap="round"/>
          <path d="M11 97L38 93l3 7-29 5m343-24 22 5-1 7-23-4" fill="#eaf0f4" stroke="#788493" strokeWidth="1"/>
          <path d="M48 126a29 29 0 0 1 58 0m200 0a29 29 0 0 1 58 0" fill="none" stroke="#566273" strokeWidth="2.1"/>
          <g fill="#354050" stroke="#566273" strokeWidth="1.5"><circle cx="77" cy="126" r="23"/><circle cx="77" cy="126" r="13" fill="#e2e7ec"/><circle cx="77" cy="126" r="4" fill="#8a95a2"/><circle cx="335" cy="126" r="23"/><circle cx="335" cy="126" r="13" fill="#e2e7ec"/><circle cx="335" cy="126" r="4" fill="#8a95a2"/></g>
          <path d="M119 117H285M112 121H291" stroke="#c9d0d8" strokeWidth="1"/>
          <path d="M27 112h20m316 0h12" stroke="#687486" strokeWidth="3" strokeLinecap="round"/>
        </g>
        {/* Front elevation */}
        <g transform="translate(430 38)" strokeLinejoin="round">
          <path d="M11 26Q19 12 37 9L49 2H86L100 10Q118 16 124 31L130 58V124Q126 137 114 140H17Q4 137 1 125V59Z" fill="url(#vehicle-body)" stroke="#566273" strokeWidth="2"/>
          <path d="M36 18Q42 10 52 10H83Q93 12 98 20L108 47H25Z" fill="url(#vehicle-glass)" stroke="#788493" strokeWidth="1.5"/>
          <path d="M14 56Q25 51 34 55L30 68H9Z M97 55Q108 51 119 56L122 68H101Z" fill="#f8fbfd" stroke="#7c8795" strokeWidth="1.4"/>
          <path d="M22 78Q37 70 65 70Q92 70 108 78L101 105H28Z" fill="#e8edf2" stroke="#687486" strokeWidth="1.5"/>
          <path d="M34 83H96M37 89H93M41 95H89" stroke="#aab4c0" strokeWidth="1.3"/>
          <path d="M10 112H28m76 0h17" stroke="#697587" strokeWidth="3.5" strokeLinecap="round"/>
          <rect x="49" y="119" width="32" height="8" rx="3" fill="#dbe0e6" stroke="#7d8794"/>
          <path d="M16 129a12 12 0 0 1 24 0m58 0a12 12 0 0 1 24 0" fill="none" stroke="#566273" strokeWidth="2"/>
        </g>
        {/* Rear elevation */}
        <g transform="translate(430 268)" strokeLinejoin="round">
          <path d="M11 26Q19 12 37 9L49 2H86L100 10Q118 16 124 31L130 58V124Q126 137 114 140H17Q4 137 1 125V59Z" fill="url(#vehicle-body)" stroke="#566273" strokeWidth="2"/>
          <path d="M34 19Q40 11 52 10H83Q94 12 99 20L105 47H27Z" fill="url(#vehicle-glass)" stroke="#788493" strokeWidth="1.5"/>
          <path d="M10 58Q18 52 30 56L27 87H8Z M101 56Q113 52 121 58L123 87H104Z" fill="#eb7775" stroke="#9e4b4d" strokeWidth="1.4"/>
          <rect x="36" y="76" width="59" height="27" rx="5" fill="#e7ebef" stroke="#788493" strokeWidth="1.4"/>
          <path d="M49 84H82M50 90H81" stroke="#b0b8c1" strokeWidth="1.2"/>
          <path d="M13 111H31m72 0h16" stroke="#697587" strokeWidth="3.5" strokeLinecap="round"/>
          <rect x="48" y="118" width="34" height="8" rx="3" fill="#dbe0e6" stroke="#7d8794"/>
          <path d="M16 129a12 12 0 0 1 24 0m58 0a12 12 0 0 1 24 0" fill="none" stroke="#566273" strokeWidth="2"/>
        </g>
        {/* Overhead silhouette */}
        <g transform="translate(260 266)">
          <path d="M27 15Q36 4 56 2H106Q126 4 135 15L145 42L151 78V153L145 193L134 218Q126 229 106 231H56Q36 229 27 218L16 193L10 153V78L16 42Z" fill="url(#vehicle-body)" stroke="#566273" strokeWidth="2.2"/>
          <path d="M40 42Q46 27 61 25H101Q116 27 122 42L131 75H31Z" fill="url(#vehicle-glass)" stroke="#788493" strokeWidth="1.5"/>
          <path d="M31 82H131V146H31Z" fill="#f2f5f7" stroke="#d2d8df" strokeWidth="1.3"/>
          <path d="M31 154H131L121 190Q115 204 101 207H61Q47 204 41 190Z" fill="url(#vehicle-glass)" stroke="#788493" strokeWidth="1.5"/>
          <path d="M31 80V150m100-70V150M20 59l-14-5m145 5 14-5M19 174l-13 5m145-5 13 5" stroke="#768291" strokeWidth="1.8"/>
          <path d="M47 73h68M47 158h68" stroke="#ccd3db" strokeWidth="1.2"/>
          <path d="M25 51q-7 1-8 10v19q0 7 7 8m117-37q7 1 8 10v19q0 7-7 8M25 157q-7 1-8 10v19q0 7 7 8m117-37q7 1 8 10v19q0 7-7 8" fill="#e8edf1" stroke="#687486" strokeWidth="1.3"/>
          <path d="M65 12V26m32-14V26M65 207v13m32-13v13" stroke="#8993a1" strokeWidth="1.5"/>
        </g>
        <g>
        {marks.map(mark=><g key={mark.id} onClick={e=>{e.stopPropagation();onRemove(mark.id)}} role="button" aria-label={`${mark.type} mark. Select to remove.`} style={{cursor:"pointer"}}>
          <circle cx={mark.x*9.8} cy={mark.y*5} r="11" fill={color(mark.type)} stroke="white" strokeWidth="2.5"/>
          <circle cx={mark.x*9.8} cy={mark.y*5} r="17" fill="transparent" stroke={color(mark.type)} strokeWidth="1.5" opacity=".48"/>
        </g>)}
        </g>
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
