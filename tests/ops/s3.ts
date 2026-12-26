/**
 * The disposable S3 server of the operations tests, set up by
 * `scripts/test-storage.sh`, which prints the variables read here.
 */
import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";

function setting(name: string): string {
  const value = process.env[`OPS_S3_${name}`];
  if (!value) {
    throw new Error(
      `Set OPS_S3_${name}. scripts/test-storage.sh starts a disposable S3 server and prints the settings.`,
    );
  }
  return value;
}

export type Identity = "ROOT" | "APP" | "BACKUP" | "TARGET_APP" | "RESTORE";

export const endpoint = () => setting("ENDPOINT");
export const sourceBucket = () => setting("SOURCE_BUCKET");
export const targetBucket = () => setting("TARGET_BUCKET");

export const keys = (identity: Identity) => ({
  accessKeyId: setting(`${identity}_ACCESS_KEY`),
  secretAccessKey: setting(`${identity}_SECRET_KEY`),
});

export const client = (identity: Identity) =>
  new S3Client({
    endpoint: endpoint(),
    region: "us-east-1",
    forcePathStyle: true,
    credentials: keys(identity),
  });

export async function listKeys(bucket: string): Promise<string[]> {
  const root = client("ROOT");
  const found: string[] = [];
  let token: string | undefined;
  do {
    const page = await root.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    for (const object of page.Contents ?? []) found.push(object.Key!);
    token = page.NextContinuationToken;
  } while (token);
  return found.sort();
}

export async function emptyBucket(bucket: string): Promise<void> {
  const root = client("ROOT");
  for (const key of await listKeys(bucket)) {
    await root.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
}
