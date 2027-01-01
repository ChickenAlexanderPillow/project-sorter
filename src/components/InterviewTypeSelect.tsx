import { useId } from "react";
import { MapPin, Video } from "lucide-react";

export type HuddleTemplate = string;

const DEFAULT_OPTIONS = [
  { value: "VIDEO_CALL", title: "Video call", Icon: Video },
  { value: "PHYSICAL", title: "In person", Icon: MapPin },
] as const;

export function InterviewTypeSelect({ value, onChange, disabled = false, legend = "Interview type", options }: {
  value: HuddleTemplate;
  disabled?: boolean;
  legend?: string;
  options?: { value: string; title: string }[];
  onChange: (value: HuddleTemplate) => void;
}) {
  const name = useId();
  const choices = options?.length
    ? options.map((option, index) => ({ ...option, Icon: index === 0 ? MapPin : Video }))
    : DEFAULT_OPTIONS;
  return (
    <fieldset className="interview-select" disabled={disabled}>
      <legend>{legend}</legend>
      <div className="interview-select-options">
        {choices.map(({ value: option, title, Icon }) => (
          <label className="interview-select-choice" key={option}>
            <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} />
            <Icon size={15} aria-hidden="true" />
            <span>{title}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
