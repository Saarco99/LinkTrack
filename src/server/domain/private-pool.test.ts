import { describe, expect, it } from "vitest";
import {
  mayTakeOut,
  privatePoolLimits,
  privatePoolNameSchema,
  privatePoolRights,
  type PrivatePoolRole,
} from "./private-pool";

it("lets Pro make one pool of 50 people and Max five of 200, and Basic none", () => {
  expect(privatePoolLimits("basic")).toEqual({ pools: 0, people: 0 });
  expect(privatePoolLimits("personal")).toEqual({ pools: 0, people: 0 });
  expect(privatePoolLimits("pro")).toEqual({ pools: 1, people: 50 });
  expect(privatePoolLimits("max")).toEqual({ pools: 5, people: 200 });
  expect(privatePoolLimits("unlimited")).toEqual(privatePoolLimits("max"));
});

it("takes a name of 1 to 40 characters, without the space around it", () => {
  expect(privatePoolNameSchema.parse("  Night Crew ")).toBe("Night Crew");
  expect(privatePoolNameSchema.safeParse("   ").success).toBe(false);
  expect(privatePoolNameSchema.safeParse("x".repeat(40)).success).toBe(true);
  expect(privatePoolNameSchema.safeParse("x".repeat(41)).success).toBe(false);
});

describe("who may do what", () => {
  it("lets everybody add tracks only when the pool says so", () => {
    expect(privatePoolRights("member", "everybody").addTracks).toBe(true);
    expect(privatePoolRights("member", "managers").addTracks).toBe(false);
    expect(privatePoolRights("manager", "managers").addTracks).toBe(true);
    expect(privatePoolRights("maker", "managers").addTracks).toBe(true);
  });

  it("gives a member nothing to manage", () => {
    expect(privatePoolRights("member", "everybody")).toEqual({
      addTracks: true,
      takeOutTracks: false,
      invite: false,
      run: false,
      leave: true,
    });
  });

  it("keeps the pool itself for the one who made it, who cannot leave it", () => {
    expect(privatePoolRights("manager", "everybody")).toMatchObject({ invite: true, run: false });
    expect(privatePoolRights("maker", "everybody")).toMatchObject({ run: true, leave: false });
  });

  it("lets a manager take out members, and only the maker a manager", () => {
    const roles: PrivatePoolRole[] = ["maker", "manager", "member"];
    const takenOutBy = (role: PrivatePoolRole) => roles.filter((other) => mayTakeOut(role, other));
    expect(takenOutBy("maker")).toEqual(["manager", "member"]);
    expect(takenOutBy("manager")).toEqual(["member"]);
    expect(takenOutBy("member")).toEqual([]);
  });
});
