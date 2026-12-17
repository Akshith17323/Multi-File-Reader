const prisma = require('../prisma');
const path = require('path');
const { getDocumentType } = require('../utils/fileTypes');
const { isLocalUrl, isFileName, normalizeFileSize, isDocumentMime } = require('../utils/validation');

async function registerLocalFile(req, res) {
    try {
        const userId = req.user.userId;
        const { fileName, fileUrl, fileSize, fileType } = req.body;

        if (!isLocalUrl(fileUrl)) {
            return res.status(400).json({ message: "A valid local file URL is required" });
        }

        const name = fileName || path.basename(decodeURIComponent(new URL(fileUrl).pathname)) || 'Untitled File';
        if (!isFileName(name) || !getDocumentType(name)) {
            return res.status(400).json({ message: "Choose a PDF, EPUB, or TXT file" });
        }
        const size = normalizeFileSize(fileSize);
        if (size === null) {
            return res.status(400).json({ message: "Invalid file size" });
        }
        if (!isDocumentMime(name, fileType)) {
            return res.status(400).json({ message: "Invalid file type" });
        }
        const type = getDocumentType(name);

        // Check if file with this fileUrl already registered for this user
        const existing = await prisma.file.findFirst({
            where: {
                userId,
                fileUrl
            }
        });

        if (existing) {
            return res.status(200).json({
                message: "File already registered",
                file: {
                    id: existing.id,
                    name: existing.fileName,
                    url: existing.fileUrl,
                    metadata: {
                        size: existing.fileSize,
                        updated: existing.createdAt,
                        contentType: existing.fileType
                    }
                }
            });
        }

        // Create new File entry
        const created = await prisma.file.create({
            data: {
                userId,
                fileName: name,
                fileUrl,
                source: "LOCAL",
                fileSize: size,
                fileType: type
            }
        });

        return res.status(201).json({
            message: "Local file registered successfully",
            file: {
                id: created.id,
                name: created.fileName,
                url: created.fileUrl,
                metadata: {
                    size: created.fileSize,
                    updated: created.createdAt,
                    contentType: created.fileType
                }
            }
        });

    } catch (err) {
        console.error("[LocalFile] Error:", err);
        return res.status(500).json({ message: "Failed to register local file", error: err.message });
    }
}

module.exports = { registerLocalFile };
