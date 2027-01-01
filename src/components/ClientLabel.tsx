import type { ClientInfo } from "../App";
import { companyLabel, type ClientIdentity } from "./clientIdentity";
import { clientTypeLabel, compactTypeName, isHuddleClientType } from "./clientTypes";
import "./ClientLabel.css";

const HUDDLE_SUFFIXES = ["EXHIBITOR", "HUDDLE", "PRODUCT", "MARIYAMEETS", "SOCIAL", "REPORT"];
let activeSuffixes: readonly string[] = HUDDLE_SUFFIXES;

export function setClientLabelSuffixes(suffixes: readonly string[]) {
  activeSuffixes = suffixes.length ? suffixes : HUDDLE_SUFFIXES;
}

/** Presentation only: the stored client token and its casing are never changed. */
export function parseClientLabel(raw:string, suffixes: readonly string[] = activeSuffixes) {
  const normalized = raw.trim().replace(/\s+/g, "_");
  const parts = normalized.split("_").filter(Boolean);
  const candidate = parts[parts.length - 1]?.toUpperCase();
  const allowed = suffixes.map((item) => item.toUpperCase());
  const type = parts.length > 1 && allowed.includes(candidate) ? candidate : null;
  return {name:(type ? parts.slice(0, -1) : parts).join(" "), type, normalized};
}

export const companyKey = (row: ClientInfo) =>
  (companyLabel(row.identity) || parseClientLabel(row.name).name).trim().replace(/\s+/g, "_").toLowerCase();

export function withVideoNumbers(clientRows: ClientInfo[]) {
  // Count the whole project, including videos hidden by filters or status.
  const counts = new Map<string, number>();
  for (const row of clientRows) {
    if (row.status === "Not a client") continue;
    const key = companyKey(row);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return clientRows.map(row => row.status !== "Not a client" && (counts.get(companyKey(row)) || 0) > 1
    ? { ...row, displayNumber: row.video_number || 1 } : row);
}

function guestNames(identity?: ClientIdentity | null) {
  return identity?.people.map(person => person.name.trim()).filter(Boolean).join(" & ");
}

export function videoLabel(identity?: ClientIdentity | null, number?: number) {
  if (!number) return "";
  return guestNames(identity) || `#${String(number).padStart(2, "0")}`;
}

export type Booking = "Paid" | "Sponsored";
export function bookingLabel(type?: string | null, sponsored?: boolean, bookingEnabled?: boolean): Booking | null {
  const enabled = bookingEnabled ?? isHuddleClientType(type);
  if (!enabled || typeof sponsored !== "boolean") return null;
  return sponsored ? "Sponsored" : "Paid";
}

export function ClientLabel({stacked=false,grouped=false,onFilterType,onFilterBooking,videoNumber,identity,name,season,type,typeNames,sponsored,bookingEnabled}:{stacked?:boolean;grouped?:boolean;onFilterType?:(type:string)=>void;onFilterBooking?:(booking:Booking)=>void;videoNumber?:number;identity?:ClientIdentity|null;sponsored?:boolean;name:string;season?:string|null;type?:string|null;typeNames?:Record<string,string>;bookingEnabled?:boolean}) {
  const parsed = parseClientLabel(name);
  const label = {...parsed, type: type?.trim() || parsed.type};
  const seasonNumber = season?.match(/^SEASON\s+(\d+)$/i)?.[1];
  const displayName = label.type ? typeNames?.[label.type.toLowerCase()] ?? clientTypeLabel(label.type) : "";
  const normalized = name.trim().replace(/\s+/g, "_");
  const suffix = label.type ? `_${label.type.toUpperCase()}` : "";
  const visibleName = suffix && normalized.toUpperCase().endsWith(suffix)
    ? normalized.slice(0, -suffix.length).replace(/_/g, " ") : label.name;
  const company = companyLabel(identity) || visibleName;
  const guests = stacked || videoNumber ? guestNames(identity) : "";
  const booking = bookingLabel(label.type, sponsored, bookingEnabled);
  if (stacked) {
    const detail = guests || (videoNumber ? `${onFilterType ? "" : "Video "}${videoLabel(null, videoNumber)}` : "");
    const typeText = label.type ? compactTypeName(label.type, typeNames) : "";
    return <span className="pepper-client-label client-stacked">
      <span className="client-identity">
        <span className="pepper-client-label-name" title={[company, detail].filter(Boolean).join(" · ")}>{grouped ? detail || visibleName : company}</span>
        {!grouped && videoNumber && detail && <span className="client-detail" title={detail}>{detail}</span>}
      </span>
      <span className="client-metadata">
        {onFilterType && label.type ? (
          <button className="compact-type" type="button" title={`Filter by ${typeText}`}
            onClick={event => { event.stopPropagation(); onFilterType(label.type!); }}>
            <span className="client-type-name">{typeText}</span>
          </button>
        ) : typeText && <span className="client-type-name" title={typeText}>{typeText}</span>}
        {seasonNumber && <span className="client-season" title={`Season ${seasonNumber}`} aria-label={`Season ${seasonNumber}`}>S{seasonNumber}</span>}
        {booking && (onFilterBooking ? (
          <button type="button" className="compact-type compact-booking" title={`Filter by ${booking}`}
            onClick={event => { event.stopPropagation(); onFilterBooking(booking); }}>
            {booking}
          </button>
        ) : <span className="client-booking">{booking}</span>)}
      </span>
    </span>;
  }
  return <span className="pepper-client-label">
    <span className="pepper-client-label-name">{company}
      {guests && <span className="client-video-person" title={guests}>{guests}</span>}
    </span>
    {!!videoNumber && !guests && <span className="client-video-number" aria-label={`Video ${videoNumber}`}>{videoLabel(null, videoNumber)}</span>}
    {label.type && <span className={`client-tag ${label.type.toLowerCase()}`}>{displayName}</span>}
    {seasonNumber && <span className="client-tag season-tag" title={`Season ${seasonNumber}`} aria-label={`Season ${seasonNumber}`}>S{seasonNumber}</span>}
    {booking && <span className="client-booking">{booking.toUpperCase()}</span>}
  </span>;
}
