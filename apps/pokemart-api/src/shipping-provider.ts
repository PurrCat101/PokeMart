export type ShipmentItem = {
  kind: 'POKEMON' | 'ITEM';
  userName: string | null;
  productId: number;
  productName: string;
  quantity: number;
};
type LabelResult =
  | { ok: true; providerShipmentId: string; trackingNumber: string }
  | { ok: false; code: string; message: string; status?: number; retryAfterMs?: number };

export async function requestLabel(
  baseUrl: string,
  timeoutMs: number,
  purchaseId: string,
  item: ShipmentItem,
): Promise<LabelResult> {
  const requestBody = {
    purchaseId,
    recipient: {
      name: item.userName || 'Lab Trainer',
      address: '1 Test Street',
    },
    items: [
      item.kind === 'POKEMON'
        ? { pokemonId: item.productId, pokemonName: item.productName, quantity: item.quantity }
        : { itemId: item.productId, itemName: item.productName, quantity: item.quantity },
    ],
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}/v1/shipments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    if (response.status === 202) {
      const label = (await response.json()) as { providerShipmentId: string; trackingNumber: string };
      if (!label.providerShipmentId || !label.trackingNumber) throw new Error('Incomplete shipping label');
      return { ok: true, providerShipmentId: label.providerShipmentId, trackingNumber: label.trackingNumber };
    }
    const seconds = Number(response.headers.get('retry-after'));
    const retryAfterMs =
      response.status === 429 && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
    const errorText = await response.text();
    let errorMsg = `HTTP ${response.status}`;
    try {
      const parsed = JSON.parse(errorText);
      if (parsed.error) errorMsg += `: ${parsed.error}`;
    } catch {
      if (errorText) errorMsg += `: ${errorText.substring(0, 100)}`;
    }

    return {
      ok: false,
      code: 'HTTP_' + response.status,
      message: errorMsg,
      status: response.status,
      retryAfterMs,
    };
  } catch (error) {
    const timeoutError =
      controller.signal.aborted || (error instanceof Error && 'code' in error && error.code === 'ETIMEDOUT');
    return {
      ok: false,
      code: timeoutError ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: timeoutError
        ? 'Provider request timed out'
        : error instanceof Error
          ? error.message
          : 'Network error',
    };
  } finally {
    clearTimeout(timeout);
  }
}
