import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Bell, CalendarDays, Camera, CarFront, Check, ChevronDown, Clock3, FileText, Gauge, Home, Info, KeyRound, PenLine, Pencil, Plus, Search, Settings, ShieldCheck, UserRound, Wrench, X } from "lucide-react";
import { SignaturePad, VehicleDiagram, type DamageMark } from "./_shared";
import "./_group.css";

const demoCustomer = {
  name: "Mohammed Ali",
  phone: "+971 50 123 4567",
  email: "mohammed.ali@example.test",
  make: "Toyota",
  model: "Land Cruiser",
  year: "2022",
  color: "Pearl White",
  plate: "K 12345",
  vin: "JTMHV05J904183627",
  mileage: "56,230",
  fuel: "Petrol",
};
const services = ["Oil Change", "Brake Check", "A/C Service", "Tire Change", "Battery Check", "General Inspection", "Other"];

function Field({ label, required, prefilled, children, note }: { label: string; required?: boolean; prefilled?: boolean; children: ReactNode; note?: string }) {
  return <label style={{display:"block",minWidth:0}}>
    <span className="checkin-label">{label}{required&&<span style={{color:"#d44b4b"}}> *</span>}{prefilled&&<span className="checkin-field-origin"><Check size={10}/> Booking</span>}</span>
    {children}
    {note&&<span style={{display:"block",fontSize:9,color:"#8991a0",marginTop:4}}>{note}</span>}
  </label>;
}
function Section({ number, icon, title, children, className="" }: { number?: string; icon?: ReactNode; title: string; children: ReactNode; className?: string }) {
  return <section className={`checkin-card ${className}`} style={{padding:"15px 16px"}}>
    <div className="checkin-section-title" style={{marginBottom:13}}>{number&&<span className="checkin-step">{number}</span>}{icon&&<span style={{width:26,height:26,display:"grid",placeItems:"center",borderRadius:50,background:"#edf1ff",color:"#293ee8"}}>{icon}</span>}{title}</div>
    {children}
  </section>;
}

export function Proposed() {
  const [form, setForm] = useState({...demoCustomer});
  const [countryCode, setCountryCode] = useState("+971");
  const [concern, setConcern] = useState("");
  const [selectedServices, setSelectedServices] = useState<string[]>([]);
  const [advisor, setAdvisor] = useState("Unassigned");
  const [checkInDate, setCheckInDate] = useState("2026-10-25");
  const [checkInTime, setCheckInTime] = useState("10:30");
  const [showDateEdit, setShowDateEdit] = useState(false);
  const [additionalNotes, setAdditionalNotes] = useState("");
  const [marks, setMarks] = useState<DamageMark[]>([]);
  const [photos, setPhotos] = useState<File[]>([]);
  const [valuables, setValuables] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [signatureMode, setSignatureMode] = useState<"draw"|"type">("draw");
  const [signature, setSignature] = useState("");
  const [hasSignature, setHasSignature] = useState(false);
  const [confirmation, setConfirmation] = useState<"complete"|"cancel"|null>(null);
  const [validation, setValidation] = useState(false);
  const [activeTab, setActiveTab] = useState<"diagram"|"photos">("diagram");
  const [plateCode, setPlateCode] = useState("K");
  const [checkInOpen, setCheckInOpen] = useState(true);
  const checkInButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const nestedDialogRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const prefilled = (key:string) => form[key as keyof typeof form] === demoCustomer[key as keyof typeof demoCustomer];
  const ready = form.name.trim() && form.phone.trim() && form.make.trim() && form.model.trim() && form.plate.trim() && form.vin.trim() && form.mileage.trim() && concern.trim() && valuables && termsAccepted && hasSignature;
  const damageCount = marks.length;
  const updateField = (key:keyof typeof form, value:string) => setForm(f=>({...f,[key]:value}));
  const updatePhotos = (files:FileList|null) => {if(files)setPhotos(p=>[...p,...Array.from(files)]);};
  const formattedDate = useMemo(()=>new Date(`${checkInDate}T00:00:00`).toLocaleDateString("en-AE",{day:"numeric",month:"short",year:"numeric"}),[checkInDate]);
  useEffect(() => {
    if (checkInOpen) {
      wasOpen.current = true;
      dialogRef.current?.focus();
    } else if (wasOpen.current) {
      wasOpen.current = false;
      checkInButtonRef.current?.focus();
    }
  }, [checkInOpen]);
  useEffect(() => {
    if (termsOpen || confirmation) nestedDialogRef.current?.focus();
    else if (checkInOpen) dialogRef.current?.focus();
  }, [termsOpen, confirmation, checkInOpen]);
  useEffect(() => {
    if (!checkInOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (termsOpen) setTermsOpen(false);
        else if (confirmation) setConfirmation(null);
        else setCheckInOpen(false);
      }
      if (event.key === "Tab" && dialogRef.current) {
        const activeDialog = termsOpen || confirmation ? nestedDialogRef.current : dialogRef.current;
        const focusable = Array.from(activeDialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]'
        ) ?? []).filter(el => el.offsetParent !== null);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
        if (activeIndex < 0) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
        else if (event.shiftKey && activeIndex === 0) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && activeIndex === focusable.length - 1) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [checkInOpen, termsOpen, confirmation]);
  const closeCheckIn = () => {
    setCheckInOpen(false);
    setHasSignature(false);
    setSignature("");
    setValidation(false);
    setConfirmation(null);
  };

  return <div className="checkin-scope checkin-proposed" style={{minHeight:"100dvh",background:"#f6f7f9"}}>
    <header style={{height:48,position:"sticky",top:0,zIndex:5,background:"#fff",borderBottom:"1px solid #e7e9ed",display:"flex",alignItems:"center",gap:18,padding:"0 clamp(12px,2vw,23px)"}}>
      <div className="ci-display" style={{fontWeight:700,fontSize:20,letterSpacing:"-.06em",whiteSpace:"nowrap"}}>ceeda<span style={{color:"#171aff"}}>»</span></div>
      <div className="ci-search" style={{height:30,flex:1,maxWidth:360,margin:"0 auto",border:"1px solid #e9ebef",borderRadius:7,background:"#f8f9fb",display:"flex",alignItems:"center",gap:8,padding:"0 10px",color:"#8790a0",fontSize:10}}><Search size={13}/>Search customers, vehicles, jobs, invoices…<span style={{marginLeft:"auto",border:"1px solid #e3e6eb",borderRadius:4,padding:"2px 5px",fontSize:9}}>⌘K</span></div>
      <button aria-label="Notifications" style={{border:0,background:"transparent",color:"#667085",padding:5}}><Bell size={16}/></button>
      <div style={{display:"flex",alignItems:"center",gap:8,whiteSpace:"nowrap"}}>
        <span style={{width:28,height:28,borderRadius:30,display:"grid",placeItems:"center",background:"#1749db",color:"#fff",fontSize:10,fontWeight:700}}>AH</span>
        <span className="ci-user-copy" style={{fontSize:10,lineHeight:1.3}}><b>Abdullah</b><span style={{display:"block",color:"#8690a0"}}>Workshop Name</span></span><ChevronDown size={12} color="#788291"/>
      </div>
    </header>
    <div className="ci-job-underlay" aria-hidden={checkInOpen}>
      <div className="ci-job-underlay-content">
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:15,flexWrap:"wrap"}}>
          <div><p className="checkin-small-label">Job · CE-241086</p><h1 className="ci-display" style={{fontSize:24,margin:"3px 0"}}>Mohammed Ali · Toyota Land Cruiser</h1><p style={{margin:0,fontSize:12,color:"#737d8d"}}>Dubai K 12345 · Booking BK-10284</p></div>
          <span style={{borderRadius:30,padding:"6px 11px",background:"#fff4de",color:"#916000",fontSize:11,fontWeight:700}}>New</span>
        </div>
        <div className="checkin-card" style={{padding:17,marginTop:17}}>
          <p className="checkin-small-label" style={{margin:"0 0 6px"}}>Next required action</p>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:18,flexWrap:"wrap"}}>
            <div><h2 style={{fontSize:16,margin:"0 0 3px"}}>Check In Vehicle</h2><p style={{margin:0,fontSize:11,color:"#737d8d"}}>Verify vehicle arrival, record mileage and start the job card.</p></div>
            <button ref={checkInButtonRef} className="checkin-primary" onClick={()=>setCheckInOpen(true)}><Check size={14}/> Start Check-in</button>
          </div>
        </div>
        <div className="checkin-card" style={{padding:17,marginTop:13}}>
          <div className="checkin-section-title" style={{marginBottom:11}}><AlertTriangle size={15} color="#667085"/>Customer concern</div>
          <p style={{fontSize:12,lineHeight:1.6,margin:0,color:"#30394a"}}>Strange noise from front left side when turning. Also need oil change and general check-up.</p>
        </div>
        <div className="checkin-card" style={{padding:17,marginTop:13}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:11}}><div className="checkin-section-title"><CarFront size={16} color="#4a54dc"/>Vehicle &amp; Job Details</div><button className="checkin-outline" style={{padding:"6px 10px",fontSize:11}}><Pencil size={12}/> Edit</button></div>
          <div className="ci-underlay-fields">{[["VIN",demoCustomer.vin],["Mileage","56,230 km"],["Bay","Not set"],["Est. Completion","Not set"],["Technician","Not assigned"]].map(([label,value])=><div key={label} style={{border:"1px solid #e4e7ec",borderRadius:8,padding:11}}><div className="checkin-small-label">{label}</div><b style={{display:"block",fontSize:12,marginTop:4}}>{value}</b></div>)}</div>
        </div>
      </div>
    </div>
    {checkInOpen&&<div className="ci-modal-backdrop" aria-hidden="true" onMouseDown={e=>{if(e.target===e.currentTarget)closeCheckIn()}}/>}
    <div className="ci-app-shell" style={{display:"grid",gridTemplateColumns:"126px minmax(0,1fr)",maxWidth:1600,minHeight:"calc(100dvh - 48px)",margin:"0 auto"}}>
      <aside className="ci-app-sidebar" style={{background:"#f4f5f7",borderRight:"1px solid #e7e9ed",padding:"14px 8px",display:"flex",flexDirection:"column",gap:3}}>
        {["Dashboard","Bookings","Customers","Vehicles","Jobs","Invoices","Inventory","Reports"].map((item,index)=><div key={item} style={{height:34,display:"flex",alignItems:"center",gap:9,padding:"0 9px",fontSize:10,color:item==="Bookings"?"#20283a":"#657083",background:item==="Bookings"?"#e8e9ed":"transparent",borderRadius:6,fontWeight:item==="Bookings"?700:500}}>
          {index===0?<Home size={14}/>:index===1?<CalendarDays size={14}/>:index===2?<UserRound size={14}/>:index===3?<CarFront size={14}/>:index===4?<Wrench size={14}/>:<FileText size={14}/>}<span className="ci-nav-label">{item}</span></div>)}
        <div style={{marginTop:"auto",height:34,display:"flex",alignItems:"center",gap:9,padding:"0 9px",fontSize:10,color:"#657083"}}><Settings size={14}/><span className="ci-nav-label">Settings</span></div>
      </aside>
      {checkInOpen&&<main ref={dialogRef} className="ci-checkin-dialog" role="dialog" aria-modal="true" aria-labelledby="checkin-modal-title" tabIndex={-1} style={{minWidth:0,padding:"14px clamp(14px,2vw,24px) 16px",maxWidth:1370,width:"100%",margin:"0 auto"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,marginBottom:9}}>
          <button type="button" onClick={closeCheckIn} style={{border:0,padding:0,background:"transparent",display:"inline-flex",alignItems:"center",gap:6,color:"#657083",fontSize:10}}><ArrowLeft size={13}/> Back to job</button>
          <div style={{display:"flex",alignItems:"center",gap:12}}><div style={{fontSize:10,color:"#687287"}}><span style={{color:"#2250df",fontWeight:700}}>New</span><span style={{padding:"0 7px",color:"#a8afbb"}}>›</span><b style={{color:"#253047"}}>Check In</b></div><button type="button" aria-label="Close check-in" onClick={closeCheckIn} style={{width:27,height:27,display:"grid",placeItems:"center",border:"1px solid #e6e9ee",borderRadius:7,background:"#fff",color:"#687386"}}><X size={14}/></button></div>
        </div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"start",gap:14,marginBottom:14,flexWrap:"wrap"}}>
          <div><h1 id="checkin-modal-title" className="ci-display ci-title" style={{fontSize:25,margin:"0 0 3px",color:"#161d2e",lineHeight:1.2}}>Vehicle Check-In</h1><p style={{margin:0,fontSize:11,color:"#737d8d"}}>Capture customer details, service requirements and vehicle condition.</p></div>
          <div style={{minWidth:205,border:"1px solid #e5e8ee",background:"#fff",borderRadius:8,padding:"8px 10px",display:"flex",alignItems:"center",gap:9}}>
            <CalendarDays size={17} color="#535f74"/><div style={{fontSize:9,color:"#758094"}}>Check-in Date &amp; Time<b style={{display:"block",fontSize:10,color:"#262f42",marginTop:2}}>{formattedDate}, {checkInTime}</b></div>
            <button type="button" onClick={()=>setShowDateEdit(!showDateEdit)} style={{border:0,background:"transparent",marginLeft:"auto",color:"#2949e9",fontSize:10,fontWeight:700}}>Edit</button>
          </div>
        </div>
        {showDateEdit&&<div className="checkin-card" style={{padding:11,display:"flex",alignItems:"end",gap:10,marginBottom:11,maxWidth:420}}>
          <Field label="Check-in date"><input className="checkin-input" type="date" value={checkInDate} onChange={e=>setCheckInDate(e.target.value)}/></Field>
          <Field label="Arrival time"><input className="checkin-input" type="time" value={checkInTime} onChange={e=>setCheckInTime(e.target.value)}/></Field>
          <button className="checkin-outline" onClick={()=>setShowDateEdit(false)}>Done</button>
        </div>}
        <div className="ci-mobile-stack" style={{display:"grid",gridTemplateColumns:"minmax(330px,.88fr) minmax(420px,1.12fr)",gap:12,alignItems:"start"}}>
          <div style={{display:"grid",gap:11,minWidth:0}}>
            <Section number="1" title="Customer Details">
              <div style={{display:"grid",gap:9}}>
                <Field label="Customer Name" required prefilled={prefilled("name")}><input className="checkin-input" value={form.name} onChange={e=>updateField("name",e.target.value)} /></Field>
                <div className="ci-customer-pair" style={{display:"grid",gridTemplateColumns:"minmax(145px,.85fr) minmax(180px,1.15fr)",gap:9}}>
                  <Field label="Phone Number" required prefilled={prefilled("phone")}><div style={{display:"flex",minWidth:0}}><select aria-label="Country phone code" className="checkin-select" value={countryCode} onChange={e=>{setCountryCode(e.target.value);setForm(f=>({...f,phone:`${e.target.value} ${f.phone.replace(/^\+\d+\s*/,"")}`}))}} style={{width:88,flex:"0 0 88px",borderRadius:"7px 0 0 7px",padding:"0 5px"}}><option value="+971">UAE +971</option><option value="+966">KSA +966</option><option value="+968">Oman +968</option><option value="+1">US +1</option></select><input className="checkin-input" style={{borderRadius:"0 7px 7px 0",minWidth:0}} value={form.phone.replace(/^\+\d+\s*/,"")} onChange={e=>setForm(f=>({...f,phone:`${countryCode} ${e.target.value}`}))} /></div></Field>
                  <Field label="Email (optional)" prefilled={prefilled("email")}><input className="checkin-input" type="email" value={form.email} onChange={e=>updateField("email",e.target.value)} /></Field>
                </div>
              </div>
            </Section>
            <Section number="2" icon={<CarFront size={15}/>} title="Vehicle Details">
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:9}}>
                <Field label="Make" required prefilled={prefilled("make")}><select className="checkin-select" value={form.make} onChange={e=>updateField("make",e.target.value)}><option>Toyota</option><option>Nissan</option><option>Mercedes-Benz</option><option>Land Rover</option><option>Other</option></select></Field>
                <Field label="Model" required prefilled={prefilled("model")}><select className="checkin-select" value={form.model} onChange={e=>updateField("model",e.target.value)}><option>Land Cruiser</option><option>Patrol</option><option>Camry</option><option>Prado</option><option>Other</option></select></Field>
                <Field label="Year" prefilled={prefilled("year")}><select className="checkin-select" value={form.year} onChange={e=>updateField("year",e.target.value)}>{["2026","2025","2024","2023","2022","2021","2020","2019","Other"].map(y=><option key={y}>{y}</option>)}</select></Field>
                <Field label="Color" prefilled={prefilled("color")}><select className="checkin-select" value={form.color} onChange={e=>updateField("color",e.target.value)}>{["Pearl White","Black","Silver","Grey","Blue","Red","Other"].map(c=><option key={c}>{c}</option>)}</select></Field>
                  <Field label="License Plate" required prefilled={prefilled("plate")}><div style={{display:"flex",gap:5}}><select className="checkin-select" aria-label="Plate emirate" style={{width:80,padding:"0 7px"}}><option>Dubai</option><option>Abu Dhabi</option><option>Sharjah</option><option>Ajman</option></select><select className="checkin-select" style={{width:52,padding:"0 7px"}} aria-label="Plate code" value={plateCode} onChange={e=>{setPlateCode(e.target.value);updateField("plate",`${e.target.value} ${form.plate.replace(/^[A-Z]\s*/,"")}`)}}>{["A","B","C","D","E","F","G","H","I","J","K"].map(code=><option key={code}>{code}</option>)}</select><input className="checkin-input" aria-label="Plate number" value={form.plate.replace(/^[A-Z]\s*/,"")} onChange={e=>updateField("plate",`${plateCode} ${e.target.value}`)}/></div></Field>
                <Field label="Mileage (km)" required prefilled={prefilled("mileage")}><div style={{position:"relative"}}><Gauge size={13} style={{position:"absolute",left:9,top:12,color:"#788295"}}/><input className="checkin-input" style={{paddingLeft:29}} inputMode="numeric" value={form.mileage} onChange={e=>updateField("mileage",e.target.value)}/></div></Field>
                <Field label="VIN" required prefilled={prefilled("vin")}><input className="checkin-input" value={form.vin} onChange={e=>updateField("vin",e.target.value)} /></Field>
                <Field label="Fuel Type" prefilled={prefilled("fuel")}><select className="checkin-select" value={form.fuel} onChange={e=>updateField("fuel",e.target.value)}><option>Petrol</option><option>Diesel</option><option>Hybrid</option><option>Electric</option></select></Field>
              </div>
              <p style={{fontSize:9,color:"#7c8695",margin:"9px 0 0"}}>Booking values are editable · demo booking BK-10284</p>
            </Section>
            <Section number="3" icon={<Wrench size={14}/>} title="Service Requirements">
              <Field label="Describe the issue / service required" required><textarea className="checkin-textarea" maxLength={500} value={concern} onChange={e=>setConcern(e.target.value)} style={{minHeight:64}} /></Field>
              <div style={{display:"flex",justifyContent:"space-between",marginTop:3,fontSize:9,color:"#8b93a1"}}><span></span><span>{concern.length}/500</span></div>
              <div style={{marginTop:10}}>
                <div className="checkin-label">Common Services (optional)</div>
                <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{services.map(service=><button key={service} type="button" className="checkin-chip" data-active={selectedServices.includes(service)} aria-pressed={selectedServices.includes(service)} onClick={()=>setSelectedServices(items=>items.includes(service)?items.filter(i=>i!==service):[...items,service])}>{selectedServices.includes(service)&&<Check size={12} />}{service}</button>)}</div>
              </div>
              <div style={{marginTop:10}}><Field label="Additional Notes (optional)"><textarea className="checkin-textarea" style={{minHeight:48}} placeholder="Any additional notes for the service advisor…" value={additionalNotes} onChange={e=>setAdditionalNotes(e.target.value)}/></Field></div>
              <div style={{marginTop:10}}><Field label="Assigned Service Advisor"><select className="checkin-select" value={advisor} onChange={e=>setAdvisor(e.target.value)}><option>Salman Ahmed</option><option>Abdullah Hassan</option><option>Fatima Nasser</option><option>Unassigned</option></select></Field></div>
            </Section>
          </div>
          <div style={{display:"grid",gap:11,minWidth:0}}>
            <Section number="4" icon={<CarFront size={15}/>} title="Vehicle Condition">
              <div className="ci-service-head" style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:9}}>
                <p style={{fontSize:10,color:"#778193",margin:0}}>Mark any existing damage, scratches or notable condition on the vehicle.</p>
                <div role="tablist" aria-label="Vehicle condition detail" style={{display:"flex",alignItems:"center",borderBottom:"1px solid #e8ebf0",whiteSpace:"nowrap"}}>
                  <button role="tab" aria-selected={activeTab==="diagram"} onClick={()=>setActiveTab("diagram")} style={{border:0,borderBottom:activeTab==="diagram"?"2px solid #171aff":"2px solid transparent",background:"transparent",padding:"5px 10px",fontSize:10,color:activeTab==="diagram"?"#203ce1":"#7c8594",fontWeight:activeTab==="diagram"?700:500}}>Diagram{damageCount>0&&<span style={{marginLeft:4}}>{damageCount}</span>}</button>
                  <button role="tab" aria-selected={activeTab==="photos"} onClick={()=>setActiveTab("photos")} style={{border:0,borderBottom:activeTab==="photos"?"2px solid #171aff":"2px solid transparent",background:"transparent",padding:"5px 9px",fontSize:10,color:activeTab==="photos"?"#203ce1":"#7c8594"}}>Photos (optional)</button>
                </div>
              </div>
              {activeTab==="diagram"?<VehicleDiagram marks={marks} onAdd={(x,y,type)=>setMarks(items=>[...items,{id:Date.now()+items.length,x,y,type,note:""}])} onRemove={id=>setMarks(items=>items.filter(m=>m.id!==id))} onNote={(id,note)=>setMarks(items=>items.map(m=>m.id===id?{...m,note}:m))} onPhoto={(id,photoName)=>setMarks(items=>items.map(m=>m.id===id?{...m,photoName}:m))}/>:<div style={{border:"1px dashed #cfd5df",borderRadius:8,minHeight:134,padding:16,display:"grid",placeItems:"center",textAlign:"center"}}>
                <input id="vehicle-photos" type="file" accept="image/*" multiple onChange={e=>updatePhotos(e.target.files)} style={{display:"none"}}/>
                <Camera size={20} color="#5968de"/><p style={{fontSize:10,color:"#6e7889",margin:"5px 0 9px"}}>Attach photos of the vehicle condition. Photos are optional.</p><label htmlFor="vehicle-photos" className="checkin-outline" style={{cursor:"pointer",padding:"6px 10px",fontSize:10}}><Plus size={12}/> Add photos</label>
                {photos.length>0&&<div style={{marginTop:9,display:"grid",gap:4,textAlign:"left"}}>{photos.map((file,i)=><span key={`${file.name}-${i}`} style={{fontSize:9,color:"#596476"}}><Camera size={10} style={{verticalAlign:"middle",marginRight:4}}/>{file.name}<button aria-label={`Remove ${file.name}`} onClick={()=>setPhotos(p=>p.filter((_,j)=>i!==j))} style={{marginLeft:6,border:0,background:"transparent",color:"#8790a0"}}><X size={11}/></button></span>)}</div>}
              </div>}
              <div style={{marginTop:8,background:"#eef4ff",borderRadius:7,padding:"8px 9px",display:"flex",alignItems:"center",gap:7,color:"#526a98",fontSize:9}}><Info size={14} color="#3161dd" style={{flexShrink:0}}/>Tap or click the diagram to mark existing damage. Add an optional note or photo to each mark.</div>
            </Section>
            <Section icon={<KeyRound size={15}/>} title="Valuables Confirmation">
              <label style={{display:"flex",alignItems:"start",gap:8,cursor:"pointer"}}>
                <input type="checkbox" checked={valuables} onChange={e=>setValuables(e.target.checked)} style={{margin:"1px 0 0",accentColor:"#2147ed",width:16,height:16,flexShrink:0}}/>
                <span><b style={{fontSize:11,color:"#263043"}}>I confirm there are no valuable items left inside the vehicle.</b><span style={{display:"block",fontSize:9,color:"#7d8797",lineHeight:1.45,marginTop:4}}>I have removed all personal belongings and valuable items from the vehicle. The workshop is not responsible for loss or damage to items left inside the vehicle.</span></span>
              </label>
            </Section>
            <Section icon={<FileText size={15}/>} title="Terms and Conditions">
              <label style={{display:"flex",alignItems:"start",gap:8,cursor:"pointer"}}>
                <input type="checkbox" checked={termsAccepted} onChange={e=>setTermsAccepted(e.target.checked)} style={{margin:"1px 0 0",accentColor:"#2147ed",width:16,height:16,flexShrink:0}}/>
                <span style={{flex:1}}><b style={{fontSize:11,color:"#263043"}}>I agree to the workshop’s Terms and Conditions.</b><span style={{display:"block",fontSize:9,color:"#7d8797",lineHeight:1.45,marginTop:4}}>I have read and agree to the workshop’s terms for vehicle servicing, including any applicable charges, storage fees and liability.</span></span>
                <button type="button" onClick={()=>setTermsOpen(true)} style={{border:0,padding:0,background:"transparent",color:"#294ce5",fontSize:9,whiteSpace:"nowrap"}}>View Terms &amp; Conditions</button>
              </label>
            </Section>
            <Section icon={<PenLine size={15}/>} title="Customer Signature">
              <div style={{display:"flex",justifyContent:"center",borderBottom:"1px solid #e8ebf0",marginBottom:8}}>
                <button type="button" onClick={()=>setSignatureMode("draw")} style={{width:"50%",border:0,borderBottom:signatureMode==="draw"?"2px solid #171aff":"2px solid transparent",background:"transparent",padding:"6px",fontSize:10,fontWeight:signatureMode==="draw"?700:500,color:signatureMode==="draw"?"#2441e3":"#798292"}}>Draw Signature</button>
                <button type="button" onClick={()=>setSignatureMode("type")} style={{width:"50%",border:0,borderBottom:signatureMode==="type"?"2px solid #171aff":"2px solid transparent",background:"transparent",padding:"6px",fontSize:10,fontWeight:signatureMode==="type"?700:500,color:signatureMode==="type"?"#2441e3":"#798292"}}>Type Name</button>
              </div>
              <SignaturePad typed={signatureMode==="type"} onTyped={setSignature} onHasSignature={setHasSignature}/>
              {!hasSignature&&<p style={{fontSize:9,color:"#8891a0",margin:"6px 0 0"}}>Signature is blank until the customer signs.</p>}
            </Section>
          </div>
        </div>
        <div className="ci-modal-footer" style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginTop:13,padding:"10px 2px 0",borderTop:"1px solid #e6e9ee"}}>
          <div style={{fontSize:9,color:"#758093",display:"flex",gap:6,alignItems:"center"}}><Clock3 size={12}/>The next stage is Checked-in; technician and bay are assigned after this step.</div>
          <div style={{display:"flex",gap:8,marginLeft:"auto"}}>
            <button type="button" className="checkin-outline" onClick={closeCheckIn} style={{minWidth:88}}>Cancel</button>
            <button type="button" className="checkin-primary" onClick={()=>{setValidation(true);if(ready)setConfirmation("complete")}} style={{minWidth:143}}><Check size={14}/> Complete Check-In</button>
          </div>
        </div>
        {validation&&!ready&&<div role="alert" style={{marginTop:8,textAlign:"right",fontSize:10,color:"#a63a36"}}>Complete required details, confirm valuables and terms, and collect a customer signature to finish.</div>}
      </main>}
    </div>
    {checkInOpen&&(termsOpen||confirmation)&&<div role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget){setTermsOpen(false);setConfirmation(null)}}} style={{position:"fixed",inset:0,zIndex:20,background:"#10182770",display:"grid",placeItems:"center",padding:16}}>
      <div ref={nestedDialogRef} role="dialog" aria-modal="true" aria-label={termsOpen?"Terms and Conditions":confirmation==="complete"?"Check-in preview complete":"Cancel check-in preview"} tabIndex={-1} className="checkin-card" style={{width:"min(100%,480px)",padding:20,boxShadow:"0 20px 70px #16203a30"}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}><h2 className="ci-display" style={{margin:0,fontSize:18}}>{termsOpen?"Terms & Conditions":confirmation==="complete"?"Check-in complete":"Cancel check-in"}</h2><button type="button" aria-label="Close dialog" onClick={()=>{setTermsOpen(false);setConfirmation(null)}} style={{border:0,background:"transparent",padding:4,color:"#667085"}}><X size={17}/></button></div>
        {termsOpen?<div style={{fontSize:11,lineHeight:1.7,color:"#5f6979"}}><p>Vehicle servicing authorization: the customer authorizes the workshop to inspect the vehicle and perform only services approved by the customer.</p><p>Estimates and approvals: additional work or parts require customer approval before proceeding.</p><p>Personal property: the customer should remove valuables before leaving the vehicle. The workshop will take reasonable care while the vehicle is in its custody.</p><p>Collection: vehicles should be collected during workshop hours. Applicable storage charges will be communicated in advance.</p><p style={{fontSize:9,color:"#969eaa"}}>Preview copy for design review. No legal terms are configured in this mockup.</p></div>:confirmation==="complete"?<div style={{fontSize:12,color:"#596476",lineHeight:1.6}}><div style={{width:38,height:38,borderRadius:50,background:"#eef5ed",color:"#41764b",display:"grid",placeItems:"center",marginBottom:12}}><ShieldCheck size={20}/></div><p style={{margin:"0 0 6px",fontWeight:700,color:"#263043"}}>Vehicle check-in preview is ready.</p><p style={{margin:0}}>This is a design preview only. No customer, booking, vehicle, or job data has been saved.</p><p style={{margin:"9px 0 0",fontSize:10}}>Next stage: Checked-in — assign a technician and service bay there.</p></div>:<div style={{fontSize:12,color:"#596476"}}><p>Leave this check-in preview? Changes will remain only in this preview session.</p></div>}
        <div style={{display:"flex",justifyContent:"flex-end",gap:8,marginTop:18}}>
          {termsOpen?<button className="checkin-primary" onClick={()=>setTermsOpen(false)}>Close terms</button>:confirmation==="complete"?<button className="checkin-primary" onClick={()=>setConfirmation(null)}>Back to form</button>:<><button className="checkin-outline" onClick={()=>setConfirmation(null)}>Keep editing</button><button className="checkin-primary" onClick={()=>{setConfirmation(null);setValidation(false)}}>Close preview</button></>}
        </div>
      </div>
    </div>}
  </div>;
}
