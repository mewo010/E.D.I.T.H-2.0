import 'package:edith/src/controller.dart';
import 'package:edith/src/mock_api.dart';
import 'package:edith/src/notifications.dart';
import 'package:edith/src/screens/chat_screen.dart';
import 'package:edith/src/screens/pairing_screen.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('pairing screen offers QR, manual entry and demo mode',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: PairingScreen(onPaired: (_) {}),
    ));

    expect(find.text('Pair with E.D.I.T.H'), findsOneWidget);
    expect(find.text('Open camera'), findsOneWidget);
    expect(find.text('Scan the QR on the PC'), findsOneWidget);
    expect(find.byType(ListView), findsOneWidget);
  });

  testWidgets('chat sends a message and renders the mock reply', (tester) async {
    final controller = EdithController(
      api: MockEdithApi(autoEvents: false),
      session: mockSession,
      notifier: Notifier(),
    );
    await controller.start();

    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: ChatScreen(controller: controller)),
    ));
    await tester.enterText(find.byType(TextField), 'hello there');
    await tester.tap(find.byIcon(Icons.send));
    await tester.pumpAndSettle();

    expect(find.text('hello there'), findsOneWidget);
    expect(find.textContaining('mock'), findsOneWidget);
    controller.dispose();
  });
}
