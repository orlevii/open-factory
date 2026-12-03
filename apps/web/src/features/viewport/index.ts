import { Frame } from "./frame";
import { useViewport, ViewportProvider } from "./viewport-context";

/** The viewport's compound parts; each reads the provider's context. */
export const Viewport = { Provider: ViewportProvider, Frame, useViewport };
