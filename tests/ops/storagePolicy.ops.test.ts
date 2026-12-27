/**
 * Each storage identity can do its own job and nothing else. The server and its
 * identities come from `docker/minio/init.sh`, run by the test setup.
 */
import {
  AbortMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  UploadPartCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  client,
  emptyBucket,
  listKeys,
  sourceBucket,
  targetBucket,
} from "./s3";

const get = (s3: S3Client, Bucket: string, Key: string) =>
  s3.send(new GetObjectCommand({ Bucket, Key })).then(async (result) => {
    return result.Body!.transformToString();
  });
const put = (s3: S3Client, Bucket: string, Key: string) =>
  s3.send(new PutObjectCommand({ Bucket, Key, Body: "content" }));
const list = (s3: S3Client, Bucket: string) =>
  s3.send(new ListObjectsV2Command({ Bucket }));
const remove = (s3: S3Client, Bucket: string, Key: string) =>
  s3.send(new DeleteObjectCommand({ Bucket, Key }));

const denied = (request: Promise<unknown>) =>
  expect(request).rejects.toMatchObject({
    $metadata: { httpStatusCode: 403 },
  });

/** Changes to the server itself, which only the root user may make. */
async function refusesAdministration(s3: S3Client, bucket: string) {
  await denied(s3.send(new CreateBucketCommand({ Bucket: "cms-made-by-key" })));
  await denied(s3.send(new DeleteBucketCommand({ Bucket: bucket })));
  await denied(
    s3.send(
      new PutBucketPolicyCommand({
        Bucket: bucket,
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: { AWS: ["*"] },
              Action: ["s3:GetObject"],
              Resource: [`arn:aws:s3:::${bucket}/*`],
            },
          ],
        }),
      }),
    ),
  );
}

describe("storage identities", () => {
  let source: string;
  let other: string;

  beforeAll(async () => {
    source = sourceBucket();
    other = targetBucket();
    await emptyBucket(source);
    await emptyBucket(other);
    await put(client("ROOT"), source, "kept.txt");
    await put(client("ROOT"), other, "other.txt");
  });

  afterAll(async () => {
    await emptyBucket(source);
    await emptyBucket(other);
  });

  it("lets the application key work in its own bucket only", async () => {
    const app = client("APP");
    await put(app, source, "from-app.txt");
    expect(await get(app, source, "from-app.txt")).toBe("content");
    expect((await list(app, source)).KeyCount).toBe(2);
    await remove(app, source, "from-app.txt");

    const upload = { Bucket: source, Key: "large.bin" };
    const { UploadId } = await app.send(
      new CreateMultipartUploadCommand(upload),
    );
    await app.send(
      new UploadPartCommand({ ...upload, UploadId, PartNumber: 1, Body: "x" }),
    );
    const parts = await app.send(new ListPartsCommand({ ...upload, UploadId }));
    expect(parts.Parts).toHaveLength(1);
    await app.send(new AbortMultipartUploadCommand({ ...upload, UploadId }));

    await denied(list(app, other));
    await denied(get(app, other, "other.txt"));
    await denied(put(app, other, "intruder.txt"));
    await denied(remove(app, other, "other.txt"));
    await refusesAdministration(app, source);
  });

  it("lets the backup key read and nothing else", async () => {
    const backup = client("BACKUP");
    expect(await get(backup, source, "kept.txt")).toBe("content");
    expect((await list(backup, source)).KeyCount).toBe(1);

    await denied(put(backup, source, "kept.txt"));
    await denied(put(backup, source, "new.txt"));
    await denied(remove(backup, source, "kept.txt"));
    await denied(
      backup.send(
        new CreateMultipartUploadCommand({ Bucket: source, Key: "large.bin" }),
      ),
    );
    await denied(list(backup, other));
    await denied(get(backup, other, "other.txt"));
    await refusesAdministration(backup, source);
    expect(await listKeys(source)).toEqual(["kept.txt"]);
  });

  it("lets the restore key write to its target without deleting", async () => {
    const restore = client("RESTORE");
    await put(restore, other, "restored.txt");
    expect(await get(restore, other, "restored.txt")).toBe("content");
    expect((await list(restore, other)).KeyCount).toBe(2);

    await denied(remove(restore, other, "restored.txt"));
    await denied(list(restore, source));
    await denied(get(restore, source, "kept.txt"));
    await denied(put(restore, source, "intruder.txt"));
    await refusesAdministration(restore, other);
  });
});
