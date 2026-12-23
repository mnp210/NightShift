/**
 * Calculator tests for RepoNight workflow validation.
 * 
 * This test demonstrates the intentional bug: add() subtracts instead of adds.
 * Expected: add(2, 3) === 5
 * Actual: add(2, 3) === -1
 * 
 * Run with: node test/calculator.test.js
 */
const { add, subtract } = require("../src/calculator.js");

let failures = 0;

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    failures++;
  } else {
    console.log(`PASS: ${message}`);
  }
}

// Test 1: add should add two numbers
const result1 = add(2, 3);
console.log(`add(2, 3) = ${result1} (expected 5)`);
assert(result1 === 5, "add(2, 3) should equal 5");

// Test 2: add should add zero correctly
const result2 = add(5, 0);
console.log(`add(5, 0) = ${result2} (expected 5)`);
assert(result2 === 5, "add(5, 0) should equal 5");

// Test 3: subtract should subtract correctly
const result3 = subtract(5, 3);
console.log(`subtract(5, 3) = ${result3} (expected 2)`);
assert(result3 === 2, "subtract(5, 3) should equal 2");

console.log(`\n${failures} test(s) failed`);
process.exit(failures > 0 ? 1 : 0);
