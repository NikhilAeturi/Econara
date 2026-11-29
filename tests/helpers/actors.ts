import type { CapBACActor } from "../../src/context/CapBACAuthContext";

export const PRESET_ACTORS: CapBACActor[] = [
  {
    id: "actor:root:admin",
    name: "Econara Admin",
    roles: ["*"],
    email: "admin@econara.io",
  },
  {
    id: "actor:human:elena_v",
    name: "Elena Vance (Board)",
    roles: ["role:executive:board_member", "role:admin"],
    email: "elena@econara.io",
  },
  {
    id: "actor:human:alex_r",
    name: "Alex Rivera (Finance)",
    roles: ["role:finance:treasury_director", "role:finance:settlement_clerk"],
    email: "alex@econara.io",
  },
  {
    id: "actor:human:dev_marcus",
    name: "Marcus Chen (BYOC Dev)",
    roles: ["role:developer"],
    email: "marcus@econara.io",
  },
  {
    id: "actor:human:viewer_sam",
    name: "Samira Khan (Viewer)",
    roles: ["role:logistics:viewer"],
    email: "samira@econara.io",
  },
];
