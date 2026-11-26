export * from "./types.js";
export { GoalContractStore, GoalContractError } from "./store.js";
export {
  isPlaceholderDescription,
  classifyCriterionHonesty,
  workHasDefinedCriteria,
  evaluateTrueFullPassHonest,
  refusePlaceholderCriteria,
  type CriterionOrigin,
} from "./criteria-honesty.js";
