/**
 * Kuya Cam · Default Client Configuration
 * Clean MPEG-DASH manifest proxy from pbbcollab.com with ClearKey DRM.
 */

const DEFAULT_CAMS = [
  {
    id: "cam-1",
    index: 0,
    number: "01",
    name: "ALL ACCESS",
    description: "Activity Area & Rooms",
    alias: "all",
    url: "/manifest/all.mpd",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  },
  {
    id: "cam-2",
    index: 1,
    number: "02",
    name: "DINING AREA",
    description: "Kitchen & Living Room",
    alias: "din",
    url: "/manifest/din.mpd",
    kid: "ea6588d030c94ca89925ac0c49974430",
    key: "3e6de4afee1eff8e14f9506b76ac9ee6"
  },
  {
    id: "cam-3",
    index: 2,
    number: "03",
    name: "EXTERNAL DEN",
    description: "Garden, Pool & Outdoor",
    alias: "ext",
    url: "/manifest/ext.mpd",
    kid: "b750a40736a24e60b5a4f256208b92c5",
    key: "af07292597f692726dcac2bd297ddf8e"
  },
  {
    id: "cam-4",
    index: 3,
    number: "04",
    name: "MAIN LIVE",
    description: "24/7 House Broadcast",
    alias: "main",
    url: "/manifest/main.mpd",
    kid: "1044e7ece2d741bcafe80d8613da104f",
    key: "f5e17f169ff05ea40c5d3f065f523942"
  },
  {
    id: "cam-5",
    index: 4,
    number: "05",
    name: "ALL ACCESS 3.0",
    description: "All Access 3.0 Stream",
    alias: "all30",
    url: "/manifest/all30.mpd",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  },
  {
    id: "cam-6",
    index: 5,
    number: "06",
    name: "HOUSE TALK",
    description: "PBB House Talk Live",
    alias: "talk",
    url: "/manifest/talk.mpd",
    kid: "b75e0a8315d0499b834c00a3d5b91935",
    key: "39876c3c4f32a11dee56078febbb67dd"
  }
];

window.DEFAULT_CAMS = DEFAULT_CAMS;
