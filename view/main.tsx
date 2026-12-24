import { createRoot } from "react-dom/client";
import { PosterView } from "./PosterView";
import "./view.css";

const root = document.getElementById("root");
if (!root) throw new Error("The page has no root element");
createRoot(root).render(<PosterView />);
