import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../controller.dart';
import '../models.dart';

class FilesScreen extends StatelessWidget {
  const FilesScreen({super.key, required this.controller});

  final EdithController controller;

  Future<void> _upload(BuildContext context) async {
    final file = await FilePicker.pickFile();
    if (file == null) return;
    final bytes = await file.readAsBytes();
    await controller.upload(file.name, bytes);
  }

  Future<void> _download(BuildContext context, FileEntry entry) async {
    final bytes = await controller.download(entry.name);
    if (bytes == null || !context.mounted) return;
    final dir = await getApplicationDocumentsDirectory();
    final target = File('${dir.path}/${entry.name}');
    await target.writeAsBytes(bytes);
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text('Saved to ${target.path}')));
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      'Send files to the PC, or pull what it saved.',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ),
                  IconButton.filled(
                    onPressed: () => _upload(context),
                    icon: const Icon(Icons.upload_file),
                    tooltip: 'Upload',
                  ),
                  IconButton(
                    onPressed: controller.refreshFiles,
                    icon: const Icon(Icons.refresh),
                    tooltip: 'Refresh',
                  ),
                ],
              ),
            ),
            Expanded(
              child: controller.files.isEmpty
                  ? const Center(child: Text('No files yet.'))
                  : ListView.separated(
                      itemCount: controller.files.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final entry = controller.files[index];
                        return ListTile(
                          leading: const Icon(Icons.insert_drive_file),
                          title: Text(entry.name),
                          subtitle: Text(entry.prettySize),
                          trailing: IconButton(
                            icon: const Icon(Icons.download),
                            onPressed: () => _download(context, entry),
                          ),
                        );
                      },
                    ),
            ),
          ],
        );
      },
    );
  }
}
