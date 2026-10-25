import { useState } from "react";
import { AlertTriangle, ArrowLeft, BarChart3, CalendarDays, CarFront, Check, ChevronRight, ClipboardList, FileText, Home, Package, Pencil, Receipt, Search, Settings, UserRound, Wrench } from "lucide-react";
import "./_group.css";

export function Current() {
  const [moreDetails, setMoreDetails] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const [vin, setVin] = useState("");
  const [mileage, setMileage] = useState("");
  const [bay, setBay] = useState("");
  const [tech, setTech] = useState("");
  const [concern, setConcern] = useState("Strange noise from front left side when turning. Also need oil change and general check-up.");
  const [details, setDetails] = useState("");
  const valid = vin.trim().length >= 5 && Number(mileage) > 0;
  const navItems = [
    {label:"Dashboard",Icon:Home},{label:"Bookings",Icon:CalendarDays},{label:"Customers",Icon:UserRound},
    {label:"Vehicles",Icon:CarFront},{label:"Jobs",Icon:Wrench},{label:"Invoices",Icon:Receipt},
    {label:"Inventory",Icon:Package},{label:"Reports",Icon:BarChart3},
  ];

  return (
    <div className="checkin-scope checkin-current min-h-screen">
      <header style={{height:54, background:"#fff", borderBottom:"1px solid #e7e9ed", display:"flex", alignItems:"center", padding:"0 22px", gap:20}}>
        <strong className="ci-display" style={{fontSize:21, color:"#111827"}}>ceeda<span style={{color:"#171aff"}}>»</span></strong>
        <div style={{height:31, flex:1, maxWidth:370, background:"#f7f8fa", border:"1px solid #e9ebef", borderRadius:7, color:"#9098a6", padding:"7px 11px", fontSize:11,display:"flex",alignItems:"center",gap:7}}><Search size={13}/>Search customers, vehicles, jobs, invoices…</div>
        <span style={{marginLeft:"auto",fontSize:11,color:"#606a7b"}}>Abdullah · Workshop Name</span>
      </header>
      <div style={{display:"grid",gridTemplateColumns:"154px minmax(0,1fr)",minHeight:"calc(100vh - 54px)"}}>
        <aside style={{background:"#f5f6f8",borderRight:"1px solid #e6e8ec",padding:"20px 13px",display:"flex",flexDirection:"column",gap:6}}>
          {navItems.map(({label,Icon})=><div key={label} style={{padding:"9px 10px",borderRadius:7,background:label==="Jobs"?"#e8e9ec":"transparent",fontSize:12,color:label==="Jobs"?"#222a38":"#646d7a",fontWeight:label==="Jobs"?700:500,display:"flex",alignItems:"center",gap:9}}><Icon size={14}/><span className="ci-nav-label">{label}</span></div>)}
          <div style={{marginTop:"auto",padding:"10px",fontSize:11,color:"#647083",display:"flex",alignItems:"center",gap:9}}><Settings size={14}/><span className="ci-nav-label">Settings</span></div>
        </aside>
        <main style={{padding:"24px clamp(16px,3vw,42px)",maxWidth:1200,width:"100%",margin:"0 auto"}}>
          <button className="checkin-outline" style={{padding:"5px 9px",border:"none",marginBottom:13}}><ArrowLeft size={14}/> Back to jobs</button>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"start",gap:15,flexWrap:"wrap",marginBottom:20}}>
            <div><p className="checkin-small-label" style={{margin:"0 0 4px"}}>Job · CE-241086</p><h1 className="ci-display" style={{fontSize:25,margin:0}}>Vehicle check-in</h1><p style={{fontSize:12,color:"#747d8d",margin:"5px 0 0"}}>Review the vehicle and job details before starting check-in.</p></div>
            <span style={{fontSize:11,padding:"6px 10px",borderRadius:20,background:"#fff4de",color:"#916000",border:"1px solid #f0deb2",fontWeight:700}}>New</span>
          </div>
          <div style={{display:"grid",gap:15}}>
            <section className="checkin-card" style={{padding:16}}>
              <div className="checkin-section-title" style={{marginBottom:14}}><span className="checkin-step">!</span> Customer concern</div>
              <p style={{fontSize:13,lineHeight:1.6,margin:0,color:"#30394a"}}>{concern || <i style={{color:"#9ca3af"}}>No customer concern recorded</i>}</p>
            </section>
            <section className="checkin-card" style={{overflow:"hidden"}}>
              <button type="button" onClick={()=>setMoreDetails(!moreDetails)} style={{width:"100%",border:0,background:"#fff",padding:"13px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",color:"#626d7c",fontSize:11,fontWeight:700,letterSpacing:".05em",textTransform:"uppercase"}}>
                <span style={{display:"flex",alignItems:"center",gap:8}}><ClipboardList size={15}/> Add more details</span><ChevronRight size={15} style={{transform:moreDetails?"rotate(90deg)":"none",transition:"transform .15s"}}/>
              </button>
              {moreDetails&&<div style={{borderTop:"1px solid #e8ebef",padding:16}}><textarea className="checkin-textarea" value={details} onChange={e=>setDetails(e.target.value)} placeholder="Add additional details, observations, or notes…" /><button className="checkin-primary" style={{marginTop:9}} onClick={()=>{setMoreDetails(false);setSaved(true)}}>Save Details</button></div>}
            </section>
            <section className="checkin-card" style={{padding:16}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:13}}>
                <div className="checkin-section-title"><CarFront size={17} color="#4045ed"/> Vehicle &amp; Job Details</div>
                <button className="checkin-outline" style={{padding:"6px 10px",fontSize:11}} onClick={()=>setEditing(!editing)}><Pencil size={12}/>{editing?"Close editor":"Edit"}</button>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:9}}>
                {[["VIN",vin||"Not set",!vin],["Mileage",mileage?`${Number(mileage).toLocaleString()} km`:"Not set",!mileage],["Bay",bay||"Not set",!bay],["Est. Completion","Not set",true],["Technician",tech||"Not assigned",!tech]].map(([label,value,empty])=><div key={String(label)} style={{border:"1px solid #e4e7ec",borderRadius:8,padding:11,minWidth:0}}><div className="checkin-small-label" style={{marginBottom:5}}>{label}{(label==="VIN"||label==="Mileage")&&!value? " *":""}</div><div style={{fontSize:12,fontWeight:600,color:empty?"#8992a1":"#252e40",overflow:"hidden",textOverflow:"ellipsis"}}>{value}</div></div>)}
              </div>
              {editing&&<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:12,borderTop:"1px solid #eceef2",paddingTop:14,marginTop:14}}>
                <label><span className="checkin-label">VIN</span><input className="checkin-input" placeholder="e.g. 1HGBH41JXMN109186" value={vin} onChange={e=>setVin(e.target.value)}/></label>
                <label><span className="checkin-label">Mileage</span><input className="checkin-input" type="number" placeholder="e.g. 45000" value={mileage} onChange={e=>setMileage(e.target.value)}/></label>
                <label><span className="checkin-label">Bay Number</span><input className="checkin-input" placeholder="e.g. Bay 1" value={bay} onChange={e=>setBay(e.target.value)}/></label>
                <label><span className="checkin-label">Estimated Completion</span><select className="checkin-select"><option>Not set</option><option>30 min</option><option>1 hour</option><option>2 hours</option><option>3 hours</option><option>1 day</option></select></label>
                <label><span className="checkin-label">Technician</span><select className="checkin-select" value={tech} onChange={e=>setTech(e.target.value)}><option value="">— None —</option><option>Omar Hassan</option><option>Ravi Menon</option><option>Hassan Al Mazrouei</option></select></label>
                <div style={{gridColumn:"1/-1",display:"flex",justifyContent:"flex-end"}}><button className="checkin-primary" onClick={()=>{setEditing(false);setSaved(true)}}>Save</button></div>
              </div>}
              {(!vin||!mileage)&&<p style={{fontSize:11,color:"#b43a35",display:"flex",alignItems:"center",gap:6,margin:"12px 0 0"}}><AlertTriangle size={14}/>VIN and mileage are required to start check-in.</p>}
            </section>
            {saved&&<div role="status" style={{padding:"10px 13px",background:"#edf8ef",borderRadius:8,color:"#397445",fontSize:12}}><Check size={14} style={{verticalAlign:"middle",marginRight:5}}/>Preview updated locally — nothing was saved.</div>}
            <div style={{display:"flex",justifyContent:"flex-end"}}><button className="checkin-primary" disabled={!valid} style={{opacity:valid?1:.55,cursor:valid?"pointer":"not-allowed"}} onClick={()=>setSaved(true)}><Wrench size={14}/> Start Check-in</button></div>
          </div>
        </main>
      </div>
    </div>
  );
}
