import { defaultHousehold, mergeHousehold, type Household } from "@tanuki/core";
import type Database from "better-sqlite3";
import { getJson, setJson } from "./db.js";

export function loadHousehold(db: Database.Database): Household {
  const stored = getJson<Household>(db, "household");
  return stored ? mergeHousehold(defaultHousehold(), stored) : defaultHousehold();
}

export function saveHousehold(db: Database.Database, household: Household): void {
  setJson(db, "household", household);
}
