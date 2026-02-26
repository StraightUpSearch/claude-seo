import { google, drive_v3 } from 'googleapis';
import { prisma } from '../utils/db.js';
import { logger, createChildLogger } from '../utils/logger.js';
import { config } from '../config.js';
import { createStructuredMessage } from '../claude/client.js';
import { buildDocumentSummaryPrompt } from '../claude/prompts.js';
import { generateEmbedding } from '../memory/store.js';
import { z } from 'zod';
import pdf from 'pdf-parse';

const log = createChildLogger({ module: 'google-drive' });

// Initialize Google Drive client
let driveClient: drive_v3.Drive | null = null;

export async function initializeGoogleDrive(): Promise<void> {
  if (!config.features.enableGoogleDrive) {
    log.info('Google Drive integration disabled');
    return;
  }

  try {
    let auth;

    if (config.googleDrive.credentialsBase64) {
      // Use base64 encoded credentials
      const credentials = JSON.parse(
        Buffer.from(config.googleDrive.credentialsBase64, 'base64').toString()
      );
      auth = new google.auth.GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/drive.readonly'],
      });
    } else if (config.googleDrive.credentialsPath) {
      // Use file path
      auth = new google.auth.GoogleAuth({
        keyFile: config.googleDrive.credentialsPath,
        scopes: ['https://www.googleapis.com/auth/drive.readonly'],
      });
    } else {
      log.warn('No Google credentials configured');
      return;
    }

    driveClient = google.drive({ version: 'v3', auth });
    log.info('Google Drive client initialized');
  } catch (error) {
    log.error({ error }, 'Failed to initialize Google Drive client');
  }
}

// ============================================
// SYNC FOLDER
// ============================================

export interface SyncResult {
  synced: number;
  failed: number;
  skipped: number;
  errors: string[];
}

export async function syncGoogleDriveFolder(
  channelId: string,
  folderId: string
): Promise<SyncResult> {
  if (!driveClient) {
    throw new Error('Google Drive client not initialized');
  }

  const result: SyncResult = {
    synced: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  log.info({ channelId, folderId }, 'Starting Google Drive folder sync');

  try {
    // List files in folder
    const response = await driveClient.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'files(id, name, mimeType, modifiedTime, webViewLink)',
      pageSize: 100,
    });

    const files = response.data.files || [];
    log.info({ channelId, fileCount: files.length }, 'Found files to sync');

    for (const file of files) {
      try {
        // Check if already synced and unchanged
        const existing = await prisma.document.findUnique({
          where: {
            channelId_source_externalId: {
              channelId,
              source: 'GOOGLE_DRIVE',
              externalId: file.id!,
            },
          },
        });

        const fileModified = new Date(file.modifiedTime!);
        if (existing && existing.lastSyncedAt && existing.lastSyncedAt >= fileModified) {
          result.skipped++;
          continue;
        }

        // Process the file
        await syncSingleFile(channelId, file);
        result.synced++;
      } catch (error) {
        result.failed++;
        result.errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Unknown error'}`);
        log.error({ error, fileName: file.name }, 'Failed to sync file');
      }
    }

    log.info({ channelId, result }, 'Folder sync completed');
    return result;
  } catch (error) {
    log.error({ error, channelId, folderId }, 'Failed to list folder contents');
    throw error;
  }
}

// ============================================
// SYNC SINGLE FILE
// ============================================

async function syncSingleFile(
  channelId: string,
  file: drive_v3.Schema$File
): Promise<void> {
  if (!driveClient) {
    throw new Error('Google Drive client not initialized');
  }

  log.info({ channelId, fileName: file.name, mimeType: file.mimeType }, 'Syncing file');

  // Determine if we can extract text
  const supportedMimeTypes = [
    'application/pdf',
    'text/plain',
    'text/markdown',
    'application/vnd.google-apps.document',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ];

  let extractedText: string | null = null;

  if (supportedMimeTypes.includes(file.mimeType!)) {
    extractedText = await extractFileContent(file);
  }

  // Generate summary if we have content
  let summary: string | null = null;

  if (extractedText && extractedText.length > 100) {
    try {
      const documentSummarySchema = z.object({
        title: z.string(),
        summary: z.string(),
        keyPoints: z.array(z.string()),
        entities: z.object({
          people: z.array(z.string()),
          companies: z.array(z.string()),
          dates: z.array(z.string()),
          metrics: z.array(z.string()),
        }),
        actionItems: z.array(z.string()),
        tags: z.array(z.string()),
      });

      const prompt = buildDocumentSummaryPrompt(
        file.name!,
        file.mimeType!,
        extractedText.slice(0, 10000) // Limit for context
      );

      const summaryResult = await createStructuredMessage({
        systemPrompt: 'You are a document summarizer. Extract key information accurately.',
        userContent: prompt,
        schema: documentSummarySchema,
        temperature: 0.3,
      });

      summary = JSON.stringify(summaryResult);
    } catch (error) {
      log.error({ error, fileName: file.name }, 'Failed to generate document summary');
    }
  }

  // Generate embedding
  const embedding = await generateEmbedding(
    `${file.name}\n\n${summary || extractedText?.slice(0, 2000) || ''}`
  );

  // Upsert document record
  if (embedding) {
    // Use raw SQL for vector type
    await prisma.$executeRaw`
      INSERT INTO documents (
        id, channel_id, source, external_id, name, mime_type, url,
        extracted_text, summary, embedding, last_synced_at, created_at, updated_at
      ) VALUES (
        ${crypto.randomUUID()}, ${channelId}, 'GOOGLE_DRIVE'::"DocSource",
        ${file.id}, ${file.name}, ${file.mimeType}, ${file.webViewLink},
        ${extractedText}, ${summary}, ${embedding}::vector, NOW(), NOW(), NOW()
      )
      ON CONFLICT (channel_id, source, external_id)
      DO UPDATE SET
        name = ${file.name},
        extracted_text = ${extractedText},
        summary = ${summary},
        embedding = ${embedding}::vector,
        last_synced_at = NOW(),
        updated_at = NOW()
    `;
  } else {
    await prisma.document.upsert({
      where: {
        channelId_source_externalId: {
          channelId,
          source: 'GOOGLE_DRIVE',
          externalId: file.id!,
        },
      },
      create: {
        channelId,
        source: 'GOOGLE_DRIVE',
        externalId: file.id!,
        name: file.name!,
        mimeType: file.mimeType!,
        url: file.webViewLink,
        extractedText,
        summary,
        lastSyncedAt: new Date(),
      },
      update: {
        name: file.name!,
        extractedText,
        summary,
        lastSyncedAt: new Date(),
      },
    });
  }

  // Create memory from document
  if (summary) {
    await prisma.memory.create({
      data: {
        channelId,
        type: 'DOCUMENT',
        title: file.name!,
        content: summary,
        sourceUrl: file.webViewLink,
        tags: ['google-drive', 'document'],
        importance: 6,
      },
    });
  }

  log.info({ channelId, fileName: file.name }, 'File synced successfully');
}

// ============================================
// EXTRACT FILE CONTENT
// ============================================

async function extractFileContent(file: drive_v3.Schema$File): Promise<string | null> {
  if (!driveClient) return null;

  try {
    // Handle Google Docs - export as plain text
    if (file.mimeType === 'application/vnd.google-apps.document') {
      const response = await driveClient.files.export({
        fileId: file.id!,
        mimeType: 'text/plain',
      });
      return response.data as string;
    }

    // Handle regular files - download and parse
    const response = await driveClient.files.get(
      { fileId: file.id!, alt: 'media' },
      { responseType: 'arraybuffer' }
    );

    const buffer = Buffer.from(response.data as ArrayBuffer);

    // PDF parsing
    if (file.mimeType === 'application/pdf') {
      const pdfData = await pdf(buffer);
      return pdfData.text;
    }

    // Plain text
    if (file.mimeType?.startsWith('text/')) {
      return buffer.toString('utf-8');
    }

    return null;
  } catch (error) {
    log.error({ error, fileName: file.name }, 'Failed to extract file content');
    return null;
  }
}

// ============================================
// SEARCH DOCUMENTS
// ============================================

export async function searchDocuments(
  channelId: string,
  query: string,
  limit = 5
): Promise<
  Array<{
    name: string;
    summary: string | null;
    url: string | null;
    similarity: number;
  }>
> {
  const embedding = await generateEmbedding(query);

  if (!embedding) {
    // Fallback to keyword search
    const docs = await prisma.document.findMany({
      where: {
        channelId,
        OR: [
          { name: { contains: query, mode: 'insensitive' } },
          { summary: { contains: query, mode: 'insensitive' } },
        ],
      },
      take: limit,
      select: {
        name: true,
        summary: true,
        url: true,
      },
    });

    return docs.map((d) => ({ ...d, similarity: 0 }));
  }

  // Semantic search
  const results = await prisma.$queryRaw<
    Array<{
      name: string;
      summary: string | null;
      url: string | null;
      similarity: number;
    }>
  >`
    SELECT name, summary, url,
           1 - (embedding <=> ${embedding}::vector) as similarity
    FROM documents
    WHERE channel_id = ${channelId}
      AND embedding IS NOT NULL
    ORDER BY embedding <=> ${embedding}::vector
    LIMIT ${limit}
  `;

  return results;
}
