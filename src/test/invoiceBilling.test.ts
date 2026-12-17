import { describe, expect, it } from "vitest";
import { projectFor, type Project } from "../../supabase/functions/google-intake/billing";

const blank = { hotel_name: null, city: null, street: null, property_name: null, entity_name: null, owner_name: null, contractor: null };
const projects: Project[] = [
  { ...blank, id: "ashland", name: "Ashland", hotel_name: "Home2 Suites", brand: "Home2 Suites", city: "Ashland", street: "400 Orange Street", entity_name: "Pump House Hospitality LLC", contractor: "Moment Construction" },
  { ...blank, id: "ontario", name: "Ontario", hotel_name: "Ontario Home2", brand: "Home2 Suites", city: "Ontario", entity_name: "TBD" },
  { ...blank, id: "muncie", name: "Muncie", hotel_name: "Muncie TPS", brand: "TownePlace Suites", city: "Muncie", entity_name: "Alishan LLC" },
  { ...blank, id: "intech", name: "Intech", hotel_name: "Intech Park TPS", brand: "TownePlace Suites", city: "Indianapolis", street: "6725 Digital Way", entity_name: "Witco Lodging LLC" },
];

describe("which project a bill belongs to", () => {
  it("follows the billed entity", () => {
    expect(projectFor("Pump House Hospitality, L.L.C.", null, projects)).toBe("ashland");
  });
  it("leaves a bill for a hotel we don't have blank, even when the brand matches", () => {
    expect(projectFor("Sonji Hospitality", "Home2 Suites Muncie", projects)).toBeNull();
    expect(projectFor(null, "Home2 Suites", projects)).toBeNull();
  });
  it("uses the property when the entity says nothing", () => {
    expect(projectFor(null, "Home2 Suites, Ontario OH", projects)).toBe("ontario");
    expect(projectFor("Witness Development", "6725 Digital Way, Indianapolis", projects)).toBe("intech");
    expect(projectFor("Moment Construction", "400 Orange Street", projects)).toBe("ashland");
    expect(projectFor(null, "Intech Park TownePlace Suites", projects)).toBe("intech");
  });
  it("leaves it blank when the billed entity and the property disagree", () => {
    expect(projectFor("Sonji Hospitality", "400 Orange Street", projects)).toBeNull();
  });
});
