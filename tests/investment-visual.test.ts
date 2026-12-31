import test from "node:test";
import assert from "node:assert/strict";
import { project } from "../src/lib/investment";
import { curve, barScale, allocation } from "../src/lib/investment-visual";
test("Return curve matches the current plan even between sampled rates", () => {
  const f = {
    price: 43,
    eps: 2,
    years: 3,
    hurdle: 12.37,
    cases: [10, 15, 20].map((pe, i) => ({ growth: 10, pe, weight: i === 1 ? 50 : 25, dividend: 2 })),
  };
  const c = curve(f, 30);
  assert.equal(c.active.price, project(f).limit);
  assert.equal(c.points[0].price, project(f).weighted);
  assert.ok(c.points.every((p, i) => !i || p.price < c.points[i - 1].price));
  assert.equal(curve({ ...f, hurdle: 200 }, 30).max, 200);
});
test("Forecast bars distinguish losses, zero and unavailable estimates", () => {
  const { zero, bars } = barScale([-25, 0, 75, null]);
  assert.equal(zero, 75);
  assert.deepEqual(
    bars.map((p) => p?.height),
    [25, 0, 75, undefined],
  );
  assert.equal(bars[0]?.top, zero);
  assert.equal(barScale([0, 0]).zero, 50);
  assert.equal(barScale([-5, -3]).zero, 0);
  assert.equal(barScale([2, 3]).zero, 100);
});
test("Allocation includes cash and omits exited positions", () => {
  assert.deepEqual(allocation(0, []), []);
  assert.equal(allocation(1500, [])[0].share, 1);
  const rows = allocation(1200, [
    ["A", 200],
    ["B", 600],
    ["C", 0],
  ]);
  assert.deepEqual(
    rows.map((x) => [x.name, x.share, x.start]),
    [
      ["现金", 0.6, 0],
      ["B", 0.3, 0.6],
      ["A", 0.1, 0.9],
    ],
  );
});
