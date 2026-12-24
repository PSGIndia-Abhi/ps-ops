import React, { Suspense } from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import router from "./router";
import "./index.css";
import "./styles/admin.css";
import "./styles/job.css";
import { APIProvider } from "@vis.gl/react-google-maps";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import HelpdeskWidget from "./helpdesk/HelpdeskWidget";

window._0xA13H1 = () => {
  console.log("RW5naW5lZXJlZCBieSBBYmhpLiBRdWlldGx5IHJlbGlhYmxlLgpTaW1wbGljaXR5IGlzIHRoZSB1bHRpbWF0ZSBzb3BoaXN0aWNhdGlvbi4gCkxlb25hcmRvIGRhIFZpbmNp Groups of four might help");
};

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <APIProvider apiKey={import.meta.env.VITE_GOOGLE_MAPS_API_KEY} 
    libraries={["geometry"]}
    >
      {/* Pages load on demand (see router.jsx). This covers the very first page of a visit;
          moving between pages keeps the current page on screen until the next one is ready. */}
      <Suspense fallback={<div className="route-loading" aria-busy="true" />}>
        <RouterProvider
         router={router}/>
      </Suspense>
      {/* Help & Support button on every signed-in page (see helpdesk/HelpdeskWidget.jsx) */}
      <HelpdeskWidget router={router} />
    </APIProvider>
  </React.StrictMode>
);