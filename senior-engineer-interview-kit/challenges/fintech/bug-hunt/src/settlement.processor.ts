import { ProviderClient } from "./provider.client";
import { TransactionRepository } from "./transaction.repository";
import type { ProviderCallback, SettlementOptions, SettlementResult } from "./types";

export class SettlementProcessor {
  constructor(
    private readonly repository: TransactionRepository,
    private readonly providerClient: ProviderClient = new ProviderClient()
  ) {}

  async handleCallback(
    callback: ProviderCallback,
    options: SettlementOptions = {}
  ): Promise<SettlementResult> {
    const transaction = await this.repository.findById(callback.transactionId);

    if (callback.status === "timeout") {
      return this.toResult(transaction);
    }

    // Idempotency
    if (transaction.processedProviderEventIds.has(callback.providerEventId)) {
      await this.providerClient.acknowledge(callback.providerEventId);
      return this.toResult(transaction);
    }

    const isSuccess = callback.status === "success";
    const overrideAllowed = options.allowReconciliationOverride === true;

    const ignore =
      transaction.status === "successful" ||
      (transaction.status === "failed" && isSuccess && !overrideAllowed);

    if (!ignore) {
      if (isSuccess) {
        transaction.status = "successful";
        transaction.providerReference = callback.providerReference;
        transaction.merchantCreditedMinor += transaction.amountMinor;
      } else {
        transaction.status = "failed";
      }
    }

    transaction.processedProviderEventIds.add(callback.providerEventId);
    await this.repository.save(transaction);
    await this.providerClient.acknowledge(callback.providerEventId);

    return this.toResult(transaction);
  }

  private toResult(transaction: {
    id: string;
    status: "pending" | "successful" | "failed";
    merchantCreditedMinor: number;
  }): SettlementResult {
    return {
      transactionId: transaction.id,
      status: transaction.status,
      merchantCreditedMinor: transaction.merchantCreditedMinor,
    };
  }
}