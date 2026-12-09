/**
 * Unified spinner interface that both Ora and MockSpinner implement
 */
export interface Spinner {
  start(text?: string): this;
  succeed(text?: string): this;
  fail(text?: string): this;
  warn(text?: string): this;
  info(text?: string): this;
  stop(): this;
  text: string;
}
