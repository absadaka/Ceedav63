import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { X } from "lucide-react";
import { SedanOutline } from "./SedanOutline";

export type DamageMark = { id: number; x: number; y: number; type: string; note: string; photoName?: string };

export function VehicleDiagram({ marks, onAdd, onRemove, onNote, onPhoto }: {
  marks: DamageMark[];
  onAdd: (x: number, y: number, type: string) => void;
  onRemove: (id: number) => void;
  onNote: (id: number, note: string) => void;
  onPhoto: (id: number, file: File) => void;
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
  return <div className="checkin-diagram">
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:8}}>
      <span style={{fontSize:10,color:"#737d8e"}}>Tap a location on the vehicle to add a condition mark.</span>
      <select aria-label="New damage mark type" className="checkin-select" value={markType} onChange={e=>setMarkType(e.target.value)} style={{width:135,height:30,padding:"4px 8px",fontSize:10}}>
        <option>Scratch</option><option>Dent</option><option>Paint damage</option><option>Other</option>
      </select>
    </div>
    <div className="checkin-condition-view" style={{padding:"8px 7px 2px"}}>
      <svg ref={svgRef} viewBox="0 0 980 500" role="img" aria-label="Vehicle condition views: left side, front, right side, rear and top. Select a position to mark existing damage." onClick={locate} style={{width:"100%",height:"auto",display:"block",cursor:"crosshair"}}>
        <g fill="none" stroke="#eef0f3" strokeWidth="1">
          <path d="M440 28V466M548 28V466M20 226H960"/>
        </g>
        <g fontFamily="DM Sans, sans-serif" fontSize="11" fontWeight="700" letterSpacing="1.2" fill="#8791a0">
          <text x="28" y="24">LEFT SIDE</text><text x="468" y="24">FRONT</text><text x="564" y="24">RIGHT SIDE</text>
          <text x="471" y="249">REAR</text><text x="285" y="249">TOP VIEW</text>
        </g>
        <SedanOutline/>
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
          <input type="file" id={`damage-photo-${mark.id}`} accept="image/png,image/jpeg,image/webp" aria-label={`Photo for damage mark ${index+1}`} style={{display:"none"}} onChange={e=>{const file=e.target.files?.[0];if(file)onPhoto(mark.id,file)}}/>
          <label htmlFor={`damage-photo-${mark.id}`} style={{display:"inline-flex",alignItems:"center",gap:4,cursor:"pointer",fontSize:9,color:"#5264d6",marginTop:4}}>{mark.photoName||"Add optional photo"}</label>
        </div>
        <button type="button" aria-label={`Remove damage mark ${index+1}`} onClick={()=>onRemove(mark.id)} style={{border:0,background:"transparent",color:"#7a8390",padding:4}}><X size={13}/></button>
      </div>)}
    </div>}
  </div>;
}
