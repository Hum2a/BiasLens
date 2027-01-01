import { describe, expect, it } from "vitest";
import { isPrivateIp } from "../src/http";

describe("address filter", () => {
  it("allows the public part of 192.0.x.x and blocks the reserved parts", () => {
    for (const ip of ["192.0.66.108", "192.0.66.51", "192.0.66.2", "192.0.1.1", "192.0.3.1", "::ffff:192.0.66.2"]) expect(isPrivateIp(ip), ip).toBe(false);
    for (const ip of ["192.0.0.1", "192.0.0.255", "192.0.2.0", "192.0.2.255", "192.168.0.1", "::ffff:192.0.2.1", "::ffff:c000:0001", "10.0.0.1", "127.0.0.1", "169.254.169.254"]) expect(isPrivateIp(ip), ip).toBe(true);
  });
});
