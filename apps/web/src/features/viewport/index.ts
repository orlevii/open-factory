import { Frame } from "./frame";
import { HelpLine } from "./help-line";
import { PageLine } from "./page-line";
import { Strip } from "./strip";
import { useViewport, ViewportProvider } from "./viewport-context";

/** The viewport's compound parts; each reads the provider's context. */
export const Viewport = {
  Provider: ViewportProvider,
  Frame,
  PageLine,
  Strip,
  Help: HelpLine,
  useViewport,
};
