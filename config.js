/**
 * Kuya Cam · Default Client Configuration
 * SENSITIVE NOTE: Production stream sources, manifests, KIDs, and KEYs are NOT stored in code!
 * They are securely fetched from the Vercel Serverless API (/api/streams) backed by Vercel Environment Variables.
 */

const DEFAULT_CAMS = [
  {
    id: "cam-1",
    index: 0,
    number: "01",
    name: "ALL ACCESS",
    description: "Activity Area & Rooms",
    url: "",
    kid: "",
    key: ""
  },
  {
    id: "cam-2",
    index: 1,
    number: "02",
    name: "DINING AREA",
    description: "Kitchen & Living Room",
    url: "",
    kid: "",
    key: ""
  },
  {
    id: "cam-3",
    index: 2,
    number: "03",
    name: "EXTERNAL DEN",
    description: "Garden, Pool & Outdoor",
    url: "",
    kid: "",
    key: ""
  },
  {
    id: "cam-4",
    index: 3,
    number: "04",
    name: "MAIN LIVE",
    description: "24/7 House Broadcast",
    url: "",
    kid: "",
    key: ""
  }
];

window.DEFAULT_CAMS = DEFAULT_CAMS;
