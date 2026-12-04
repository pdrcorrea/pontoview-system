import type { OperatingHours, OperatingPeriod } from "../types";
import { defaultOperatingHours, withOperatingPeriods } from "./operatingHours";

const days = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export function OperatingPeriodsEditor({ value, onChange }: { value: OperatingHours; onChange: (v: OperatingHours) => void }) {
  const periods = value.periods?.length ? value.periods : [{ weekdays: value.weekdays, start: value.start, end: value.end }];
  const update = (index: number, patch: Partial<OperatingPeriod>) => onChange(withOperatingPeriods(value, periods.map((p, i) => i === index ? { ...p, ...patch } : p)));
  return <div className="operating-fields">
    {periods.map((p, index) => <fieldset className="screen-picker" key={index}>
      <legend>Período {index + 1}</legend>
      <div className="weekday-picker">{days.map((day, i) => <label key={day}><input type="checkbox" checked={p.weekdays.includes(i)} onChange={() => update(index, { weekdays: p.weekdays.includes(i) ? p.weekdays.filter(d => d !== i) : [...p.weekdays, i].sort((a,b) => a-b) })} /><span>{day}</span></label>)}</div>
      <div className="form-row"><label>Ligar às<input type="time" required value={p.start} onChange={e => update(index, {start: e.target.value})} /></label><label>Entrar em repouso às<input type="time" required value={p.end} onChange={e => update(index, {end: e.target.value})} /></label></div>
      {periods.length > 1 && <button type="button" className="btn secondary" onClick={() => onChange(withOperatingPeriods(value, periods.filter((_, i) => i !== index)))}>Remover período</button>}
    </fieldset>)}
    <button type="button" className="btn secondary" onClick={() => onChange(withOperatingPeriods(value, [...periods, { weekdays: [...defaultOperatingHours.weekdays], start: "14:00", end: "22:00" }]))}>+ Adicionar período</button>
  </div>;
}
