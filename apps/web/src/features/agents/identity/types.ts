/** A manager is named by its principal ref (an agent's or a person's). */
export type ManagerRef = string;

/** Every identity part is controlled: the caller owns the value, the error and the draft. */
export type FieldProps<T> = {
  value: T;
  onChange: (v: T) => void;
  onBlur?: () => void;
  error?: string;
  readOnly?: boolean;
  /** A write is in flight: the control stays in place, read-only until it settles (never static text). */
  busy?: boolean;
};
