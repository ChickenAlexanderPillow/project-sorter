import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { newCompany, type ClientIdentity } from "./clientIdentity";
import "./ClientIdentityEditor.css";

export function ClientIdentityEditor({value,onChange,disabled=false}:{value:ClientIdentity;onChange:(value:ClientIdentity)=>void;disabled?:boolean}) {
  const move = (index:number, delta:number) => {
    const companies=[...value.companies];
    [companies[index],companies[index+delta]]=[companies[index+delta],companies[index]];
    onChange({...value,companies});
  };
  return <fieldset className="identity-editor" disabled={disabled}><legend>Companies & people</legend>
    {value.companies.map((company,index)=><div className="identity-company" key={company.id}>
      <div className="identity-line"><input className="inline-input" aria-label={`Company ${index+1}`} placeholder="Company name" value={company.name} onChange={e=>onChange({...value,companies:value.companies.map(c=>c.id===company.id?{...c,name:e.target.value}:c)})}/>
        <button type="button" className="ghost" aria-label="Move company up" disabled={index===0} onClick={()=>move(index,-1)}><ArrowUp size={14}/></button>
        <button type="button" className="ghost" aria-label="Move company down" disabled={index===value.companies.length-1} onClick={()=>move(index,1)}><ArrowDown size={14}/></button>
        <button type="button" className="ghost" aria-label="Remove company" disabled={value.companies.length===1||value.people.some(p=>p.company_id===company.id)} onClick={()=>onChange({...value,companies:value.companies.filter(c=>c.id!==company.id)})}><X size={14}/></button>
      </div>
      {value.people.filter(p=>p.company_id===company.id).map(person=><div className="identity-person identity-line" key={person.id}>
        <input className="inline-input" aria-label="Person name" placeholder="Name" value={person.name} onChange={e=>onChange({...value,people:value.people.map(p=>p.id===person.id?{...p,name:e.target.value}:p)})}/>
        <input className="inline-input" aria-label="Job title" placeholder="Job title (optional)" value={person.title} onChange={e=>onChange({...value,people:value.people.map(p=>p.id===person.id?{...p,title:e.target.value}:p)})}/>
        <select aria-label={`Company for ${person.name||"person"}`} value={person.company_id} onChange={e=>onChange({...value,people:value.people.map(p=>p.id===person.id?{...p,company_id:e.target.value}:p)})}>{value.companies.map(c=><option key={c.id} value={c.id}>{c.name||"Company"}</option>)}</select>
        <button type="button" className="ghost" aria-label="Remove person" onClick={()=>onChange({...value,people:value.people.filter(p=>p.id!==person.id)})}><X size={14}/></button>
      </div>)}
      <button type="button" className="ghost" disabled={value.people.length>=4} onClick={()=>onChange({...value,people:[...value.people,{id:crypto.randomUUID(),name:"",title:"",company_id:company.id}]})}><Plus size={14}/> Person</button>
    </div>)}
    <button type="button" className="ghost" onClick={()=>onChange({...value,companies:[...value.companies,newCompany()]})}><Plus size={14}/> Company</button>
  </fieldset>;
}
