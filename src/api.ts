const HMH_API = "https://api.hmh.gov.mv/api/queue/0";
const HMH_TOKEN = process.env.HMH_TOKEN!;

export interface QueueRoom {
  roomNumber: string;
  currentToken: number;
  isPriority: boolean;
}

export async function fetchQueue(): Promise<QueueRoom[] | null> {
  try {
    const res = await fetch(HMH_API, {
      headers: { authorization: HMH_TOKEN },
    });

    if (!res.ok) return null;

    const json = await res.json() as { success: boolean; data: any[] };
    if (!json.success || !Array.isArray(json.data)) return null;

    return json.data.map((item) => ({
      roomNumber: item.RoomLabel,
      currentToken: parseInt(item.TokenNo),
      isPriority: item.Pq === "1",
    }));
  } catch {
    return null;
  }
}
