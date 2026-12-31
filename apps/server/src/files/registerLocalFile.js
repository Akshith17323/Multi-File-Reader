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
        const responseFile = file => ({
            id: file.id,
            name: file.fileName,
            url: file.fileUrl,
            metadata: {
                size: file.fileSize,
                updated: file.createdAt,
                contentType: file.fileType
            }
        });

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
                file: responseFile(existing)
            });
        }

        // Create new File entry
        let created;
        try {
            created = await prisma.file.create({
                data: {
                    userId,
                    fileName: name,
                    fileUrl,
                    source: "LOCAL",
                    fileSize: size,
                    fileType: type
                }
            });
        } catch (err) {
            // Another request registered this file between the check and the insert.
            if (err.code !== 'P2002') throw err;
            const winner = await prisma.file.findFirst({ where: { userId, fileUrl } });
            if (!winner) throw err;
            return res.status(200).json({
                message: "File already registered",
                file: responseFile(winner)
            });
        }

        return res.status(201).json({
            message: "Local file registered successfully",
            file: responseFile(created)
        });

    } catch (err) {
        console.error("[LocalFile] Error:", err);
        return res.status(500).json({ message: "Failed to register local file" });
    }
}

module.exports = { registerLocalFile };
