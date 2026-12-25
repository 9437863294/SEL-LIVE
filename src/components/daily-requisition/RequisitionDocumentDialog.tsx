
'use client';

import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { db } from '@/lib/firebase';
import { storage } from '@/lib/firebase-storage';
import { doc, updateDoc, arrayUnion, arrayRemove } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import type { DailyRequisitionEntry, Attachment } from '@/lib/types';
import { Loader2, Upload, Paperclip, Download, Eye, Trash2, File as FileIcon, X } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useAuth } from '@/components/auth/AuthProvider';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';

interface RequisitionDocumentDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  requisition: DailyRequisitionEntry | null;
  onUploadComplete: () => void;
  canEdit: boolean;
  canDownload: boolean;
}

export function RequisitionDocumentDialog({ isOpen, onOpenChange, requisition, onUploadComplete, canEdit, canDownload }: RequisitionDocumentDialogProps) {
  const { toast } = useToast();
  const { user } = useAuth();
  const { log } = useActivityLogger(ACTIVITY_MODULES.DAILY_REQUISITION);
  const [isUploading, setIsUploading] = useState(false);
  const [filesToUpload, setFilesToUpload] = useState<File[]>([]);
  const [currentAttachments, setCurrentAttachments] = useState<Attachment[]>([]);
  // The document status as this dialog last wrote it — the `requisition` prop goes stale after an
  // upload or delete until the parent refetches, and the audit log needs the real "from".
  const [currentDocStatus, setCurrentDocStatus] = useState<string>('Pending');

  useEffect(() => {
    if (requisition) {
      setCurrentAttachments(requisition.attachments || []);
      setCurrentDocStatus(
        requisition.documentStatus ||
          ((requisition.attachments?.length ?? 0) > 0 ? 'Uploaded' : 'Pending'),
      );
    }
  }, [requisition]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setFilesToUpload(Array.from(e.target.files));
    }
  };

  const handleUpload = async () => {
    if (!requisition || filesToUpload.length === 0 || !user) return;
    setIsUploading(true);

    try {
      const attachmentUrls: Attachment[] = [];
      for (const file of filesToUpload) {
        // Stamped, so a second file of the same name does not replace the first.
        const storagePath = `daily-requisitions/${requisition.id}/${Date.now()}-${attachmentUrls.length + 1}-${file.name}`;
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, file);
        const downloadURL = await getDownloadURL(storageRef);
        attachmentUrls.push({ name: file.name, url: downloadURL });
      }

      const reqRef = doc(db, 'dailyRequisitions', requisition.id);
      await updateDoc(reqRef, {
        attachments: arrayUnion(...attachmentUrls),
        documentStatus: 'Uploaded',
        documentStatusUpdatedAt: new Date(),
        documentStatusUpdatedById: user.id,
      });

      void log(
        'Upload Requisition Attachment',
        {
          receptionNo: requisition.receptionNo ?? null,
          fileNames: attachmentUrls.map((a) => a.name),
          fileCount: attachmentUrls.length,
          attachmentCount: currentAttachments.length + attachmentUrls.length,
          documentStatus: { from: currentDocStatus, to: 'Uploaded' },
        },
        { recordId: requisition.id, recordRef: requisition.receptionNo || undefined },
      );
      setCurrentDocStatus('Uploaded');
      
      toast({ title: "Success", description: `${filesToUpload.length} file(s) uploaded successfully.` });
      setFilesToUpload([]);
      setCurrentAttachments(prev => [...prev, ...attachmentUrls]);
    } catch (error) {
      console.error("Upload failed:", error);
      toast({ title: "Upload Failed", description: "Could not upload files.", variant: "destructive" });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteAttachment = async (attachmentToDelete: Attachment) => {
    if (!requisition || !user || !canEdit) return;
    
    const originalAttachments = [...currentAttachments];
    setCurrentAttachments(prev => prev.filter(att => att.url !== attachmentToDelete.url));

    try {
      // By its own link, whichever folder it was uploaded to. One already gone still comes off the list.
      await deleteObject(ref(storage, attachmentToDelete.url)).catch((error: { code?: string }) => {
        if (error?.code !== 'storage/object-not-found') throw error;
      });

      const reqRef = doc(db, 'dailyRequisitions', requisition.id);
      
      const updateData: any = {
        attachments: arrayRemove(attachmentToDelete),
        documentStatusUpdatedAt: new Date(),
        documentStatusUpdatedById: user.id,
      };

      const remainingAttachments = originalAttachments.filter(att => att.url !== attachmentToDelete.url);
      if (remainingAttachments.length === 0) {
        updateData.documentStatus = 'Pending';
      }
      
      await updateDoc(reqRef, updateData);

      const nextDocStatus: string = updateData.documentStatus ?? currentDocStatus;
      void log(
        'Delete Requisition Attachment',
        {
          receptionNo: requisition.receptionNo ?? null,
          fileName: attachmentToDelete.name ?? null,
          attachmentCount: remainingAttachments.length,
          documentStatus: { from: currentDocStatus, to: nextDocStatus },
        },
        { recordId: requisition.id, recordRef: requisition.receptionNo || undefined },
      );
      setCurrentDocStatus(nextDocStatus);
      
      toast({ title: "Success", description: "Attachment deleted." });
    } catch (error) {
        console.error("Error deleting attachment:", error);
        setCurrentAttachments(originalAttachments);
        toast({ title: "Error", description: "Failed to delete attachment.", variant: "destructive" });
    }
  };
  
  const handleClose = () => {
    onUploadComplete();
    onOpenChange(false);
    setFilesToUpload([]);
  };

  if (!requisition) return null;

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Manage Documents for {requisition.receptionNo}</DialogTitle>
          <DialogDescription>
            Upload, view, or delete documents related to this requisition entry.
          </DialogDescription>
        </DialogHeader>
        <div className="py-4 space-y-6">
            <div>
                <h3 className="text-sm font-medium mb-2">Existing Documents</h3>
                <ScrollArea className="h-48 border rounded-md p-2">
                    {currentAttachments.length > 0 ? (
                        <div className="space-y-2">
                            {currentAttachments.map((file, index) => (
                                <div key={index} className="flex items-center justify-between p-2 bg-muted rounded-md">
                                    <div className="flex items-center gap-2 overflow-hidden">
                                        <Paperclip className="h-4 w-4 shrink-0" />
                                        <span className="text-sm font-medium truncate">{file.name}</span>
                                    </div>
                                    <div className="flex items-center shrink-0">
                                        <Button asChild variant="outline" size="sm" className="mr-2 h-7" disabled={!canDownload}>
                                            <a href={file.url} target="_blank" rel="noopener noreferrer">
                                                <Eye className="mr-2 h-3 w-3" /> View
                                            </a>
                                        </Button>
                                         <Button asChild variant="outline" size="sm" className="h-7" disabled={!canDownload}>
                                           <a href={file.url} download={file.name}>
                                              <Download className="mr-2 h-3 w-3" /> Download
                                           </a>
                                         </Button>
                                        <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => handleDeleteAttachment(file)} disabled={!canEdit}>
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="text-sm text-muted-foreground text-center py-4">No documents found.</p>
                    )}
                </ScrollArea>
            </div>
            {canEdit && (
                <div>
                     <h3 className="text-sm font-medium mb-2">Upload New Documents</h3>
                    <div className="space-y-4">
                        <Input type="file" multiple onChange={handleFileChange} disabled={isUploading}/>
                        {filesToUpload.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-sm font-medium">Selected files:</p>
                                <div className="space-y-1">
                                    {filesToUpload.map((file, i) => (
                                        <div key={i} className="flex items-center justify-between p-1 bg-muted/50 rounded-md">
                                            <div className="flex items-center gap-2">
                                                <FileIcon className="h-4 w-4" />
                                                <span className="text-sm">{file.name}</span>
                                            </div>
                                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setFilesToUpload(prevFiles => prevFiles.filter((_, index) => index !== i))}>
                                                <X className="h-3 w-3" />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                        <Button onClick={handleUpload} disabled={isUploading || filesToUpload.length === 0} className="w-full">
                            {isUploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                            Upload {filesToUpload.length} file(s)
                        </Button>
                    </div>
                </div>
            )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={handleClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
