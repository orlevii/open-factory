import { Address } from "./address-row";
import { ChromeBar, Plate, PlateFrame } from "./browser-plate";
import { Frame } from "./frame";
import { HelpLine } from "./help-line";
import { KeyboardToggle } from "./keyboard-toggle";
import { RequestLine } from "./request-line";
import { Strip } from "./strip";
import { Tabs } from "./tab-row";
import { useViewport, ViewportProvider } from "./viewport-context";
import { ZoomToggle } from "./zoom-toggle";

/** The viewport's compound parts; each reads the provider's context. */
export const Viewport = {
  Provider: ViewportProvider,
  Plate,
  Chrome: ChromeBar,
  PlateFrame,
  Tabs,
  Address,
  Frame,
  RequestLine,
  Strip,
  Keyboard: KeyboardToggle,
  Zoom: ZoomToggle,
  Help: HelpLine,
  useViewport,
};
