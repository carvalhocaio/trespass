import {
  calculateCvssV3BaseScore,
  parseCvssScore,
  parseTextSeverity,
  scoreToSeverity,
} from "@server/services/scanner/cvss";
import { describe, expect, it } from "vitest";

describe("calculateCvssV3BaseScore", () => {
  it("computes standard CVSS v3.1 critical vector (Log4Shell 10.0)", () => {
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H")
    ).toBe(10.0);
  });

  it("computes unchanged-scope critical vector (9.8)", () => {
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H")
    ).toBe(9.8);
  });

  it("computes high, medium, and zero-impact vectors", () => {
    expect(
      calculateCvssV3BaseScore("CVSS:3.0/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N")
    ).toBe(5.4);
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N")
    ).toBe(1.8);
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N")
    ).toBe(0);
  });

  it("returns null for invalid prefixes, missing scope, or missing metrics", () => {
    expect(calculateCvssV3BaseScore("CVSS:2.0/AV:N/AC:L")).toBeNull();
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:X/C:H/I:H/A:H")
    ).toBeNull();
    expect(
      calculateCvssV3BaseScore("CVSS:3.1/AV:N/AC:L/S:U/C:H/I:H/A:H")
    ).toBeNull();
    expect(calculateCvssV3BaseScore("CVSS:3.1/S:U")).toBeNull();
    expect(
      calculateCvssV3BaseScore(
        "CVSS:3.1/NO_COLON/S:U/AV:N/AC:L/PR:N/UI:N/C:H/I:H/A:H"
      )
    ).toBe(9.8);
  });
});

describe("parseCvssScore & scoreToSeverity & parseTextSeverity", () => {
  it("parses numeric scores, vector strings, and invalid inputs", () => {
    expect(parseCvssScore("9.8")).toBe(9.8);
    expect(
      parseCvssScore(" CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H ")
    ).toBe(9.8);
    expect(parseCvssScore("not-a-number")).toBeNull();
    expect(parseCvssScore(undefined)).toBeNull();
  });

  it("maps scores to severity thresholds", () => {
    expect(scoreToSeverity(9.0)).toBe("critical");
    expect(scoreToSeverity(7.5)).toBe("high");
    expect(scoreToSeverity(4.0)).toBe("medium");
    expect(scoreToSeverity(3.9)).toBe("low");
  });

  it("maps textual database_specific severities", () => {
    expect(parseTextSeverity("CRITICAL")).toBe("critical");
    expect(parseTextSeverity("high")).toBe("high");
    expect(parseTextSeverity("MODERATE")).toBe("medium");
    expect(parseTextSeverity("medium")).toBe("medium");
    expect(parseTextSeverity("LOW")).toBe("low");
    expect(parseTextSeverity("UNKNOWN")).toBeNull();
    expect(parseTextSeverity(undefined)).toBeNull();
  });
});
