import 'package:material_ui/material_ui.dart';

import '../controller.dart';
import '../models.dart';

class ActivityScreen extends StatelessWidget {
  const ActivityScreen({super.key, required this.controller});

  final EdithController controller;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final confirmation = controller.confirmation;
        return DefaultTabController(
          length: 3,
          child: Column(
            children: [
              if (confirmation != null)
                _ConfirmationCard(
                  confirmation: confirmation,
                  onApprove: () => controller.answerConfirmation(true),
                  onCancel: () => controller.answerConfirmation(false),
                ),
              const TabBar(tabs: [
                Tab(text: 'Tasks'),
                Tab(text: 'Routines'),
                Tab(text: 'Reminders'),
              ]),
              Expanded(
                child: TabBarView(
                  children: [
                    _TaskList(tasks: controller.tasks),
                    _RoutineList(routines: controller.routines),
                    _RoutineList(routines: controller.reminders),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _ConfirmationCard extends StatelessWidget {
  const _ConfirmationCard({
    required this.confirmation,
    required this.onApprove,
    required this.onCancel,
  });

  final Confirmation confirmation;
  final VoidCallback onApprove;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Card(
      color: scheme.errorContainer,
      margin: const EdgeInsets.all(12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              confirmation.title,
              style: Theme.of(context).textTheme.titleMedium,
            ),
            if (confirmation.detail.isNotEmpty) ...[
              const SizedBox(height: 4),
              Text(confirmation.detail),
            ],
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(onPressed: onCancel, child: const Text('Cancel')),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: onApprove,
                  child: const Text('Approve'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _TaskList extends StatelessWidget {
  const _TaskList({required this.tasks});

  final List<TaskItem> tasks;

  @override
  Widget build(BuildContext context) {
    if (tasks.isEmpty) {
      return const Center(child: Text('No background tasks.'));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(12),
      itemCount: tasks.length,
      separatorBuilder: (_, _) => const Divider(),
      itemBuilder: (context, index) {
        final task = tasks[index];
        return ListTile(
          leading: Icon(
            task.status == 'done'
                ? Icons.check_circle
                : task.status == 'running'
                    ? Icons.sync
                    : Icons.error_outline,
          ),
          title: Text(task.title),
          subtitle: Text(
            [task.status, if (task.agent.isNotEmpty) task.agent].join(' · '),
          ),
        );
      },
    );
  }
}

class _RoutineList extends StatelessWidget {
  const _RoutineList({required this.routines});

  final List<RoutineItem> routines;

  @override
  Widget build(BuildContext context) {
    if (routines.isEmpty) {
      return const Center(child: Text('Nothing scheduled.'));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(12),
      itemCount: routines.length,
      separatorBuilder: (_, _) => const Divider(),
      itemBuilder: (context, index) {
        final routine = routines[index];
        return ListTile(
          leading: Icon(routine.isReminder ? Icons.alarm : Icons.repeat),
          title: Text(routine.name),
          subtitle: Text(
            [
              routine.enabled ? 'enabled' : 'paused',
              routine.when,
              if (routine.lastResult.isNotEmpty) routine.lastResult,
            ].join(' · '),
          ),
        );
      },
    );
  }
}
