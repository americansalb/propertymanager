/** "1" reads as "Unit 1"; named units ("Main", "Garden") stand alone. */
export function unitTitle(unitNumber: string): string {
  return /^\d/.test(unitNumber) ? `Unit ${unitNumber}` : unitNumber;
}

/** Where someone lives, in a few words: "Unit 2F at Oakdale Duplex", or just the house. */
export function placeLabel(unitNumber: string, propertyName: string): string {
  return unitNumber.trim().toLowerCase() === "main"
    ? propertyName
    : `${unitTitle(unitNumber)} at ${propertyName}`;
}
