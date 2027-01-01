import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { findPrivatePool, type PrivatePoolInside } from "@/server/repositories/private-pool-access";

/** The pool in the address, for somebody who is in it. Nobody else learns that there is one. */
export async function poolOf(
  userId: string,
  params: Promise<{ poolId: string }>,
): Promise<PrivatePoolInside> {
  const id = z.uuid().safeParse((await params).poolId);
  return (id.success && (await findPrivatePool(userId, id.data))) || notFound();
}
