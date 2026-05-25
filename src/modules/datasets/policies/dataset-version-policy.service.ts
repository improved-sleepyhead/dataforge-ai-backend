import { ConflictException, Injectable } from "@nestjs/common"

import {
  canCreateInitialDatasetVersion,
  canTransitionDatasetVersionState,
  DatasetVersionState
} from "../dataset-version-state-machine"

@Injectable()
export class DatasetVersionPolicyService {
  canCreateInitial(state: DatasetVersionState): boolean {
    return canCreateInitialDatasetVersion(state)
  }

  canTransition(from: DatasetVersionState, to: DatasetVersionState): boolean {
    return canTransitionDatasetVersionState(from, to)
  }

  assertCanCreateInitial(state: DatasetVersionState): void {
    if (!this.canCreateInitial(state)) {
      throw new ConflictException("Initial DatasetVersion state must be RAW")
    }
  }

  assertCanTransition(
    from: DatasetVersionState,
    to: DatasetVersionState
  ): void {
    if (!this.canTransition(from, to)) {
      throw new ConflictException(
        `DatasetVersion transition ${from} -> ${to} is not allowed`
      )
    }
  }
}
