import { describe, expect, it } from "vitest";
import {
  cleanProfessorName,
  legacyProfessorName,
  professorNameKey
} from "./professor-name.js";

describe("professor names", () => {
  it("trims and collapses whitespace while preserving display capitalization", () => {
    expect(cleanProfessorName("  Prof.   Asha   Sharma  ")).toBe("Prof. Asha Sharma");
  });

  it("uses a case-insensitive stable identity key", () => {
    expect(professorNameKey("PROF. Asha Sharma")).toBe("prof. asha sharma");
  });

  it("creates a deterministic display name for legacy magic-link accounts", () => {
    expect(legacyProfessorName("asha@college.edu")).toBe("Prof. asha@college.edu");
  });
});
