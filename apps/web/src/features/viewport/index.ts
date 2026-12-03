import { Frame } from "./frame";
import { HelpLine } from "./help-line";
import { KeyboardToggle } from "./keyboard-toggle";
import { PageLine } from "./page-line";
import { RequestLine } from "./request-line";
import { Strip } from "./strip";
import { useViewport, ViewportProvider } from "./viewport-context";
import { ZoomToggle } from "./zoom-toggle";

/** The viewport's compound parts; each reads the provider's context. */
export const Viewport = {
  Provider: ViewportProvider,
  Frame,
  PageLine,
  RequestLine,
  Strip,
  Keyboard: KeyboardToggle,
  Zoom: ZoomToggle,
  Help: HelpLine,
  useViewport,
};
