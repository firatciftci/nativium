package dev.nativium.axactions;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

public final class Runner extends Instrumentation {
  private static final String ELEMENTS = "ACTION_ARGUMENT_HTML_ELEMENT_STRING_VALUES";
  private Bundle arguments;
  private UiAutomation automation;
  private final List<JSONObject> traversed = new ArrayList<>();
  private final List<String> announced = new ArrayList<>();

  @Override
  public void onCreate(Bundle arguments) {
    super.onCreate(arguments);
    this.arguments = arguments;
    start();
  }

  @Override
  public void onStart() {
    Bundle results = new Bundle();
    try {
      results.putString("result", run(new JSONArray(arguments.getString("steps", "[]"))).toString());
    } catch (Exception error) {
      results.putString("result", "{\"error\":" + JSONObject.quote(String.valueOf(error)) + "}");
    }
    finish(Activity.RESULT_OK, results);
  }

  private JSONObject run(JSONArray steps) throws Exception {
    automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
    AccessibilityServiceInfo info = automation.getServiceInfo();
    info.flags |= AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS | AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS | AccessibilityServiceInfo.FLAG_REQUEST_TOUCH_EXPLORATION_MODE;
    info.eventTypes = AccessibilityEvent.TYPES_ALL_MASK;
    info.feedbackType = AccessibilityServiceInfo.FEEDBACK_SPOKEN;
    automation.setServiceInfo(info);
    automation.setOnAccessibilityEventListener(this::record);
    settle();
    SystemClock.sleep(2000);
    automation.clearCache();
    JSONObject out = new JSONObject();
    AccessibilityNodeInfo root = automation.getRootInActiveWindow();
    AccessibilityNodeInfo carrier = root == null ? null : search(root, node -> node.getExtras().containsKey(ELEMENTS));
    out.put("elements", carrier == null ? JSONObject.NULL : carrier.getExtras().getString(ELEMENTS));
    JSONArray results = new JSONArray();
    for (int index = 0; index < steps.length(); index++) {
      mark("step " + index);
      results.put(step(steps.getJSONObject(index)));
      SystemClock.sleep(700);
    }
    out.put("steps", results);
    return out;
  }

  private void announce(String text) {
    synchronized (announced) {
      if (!announced.contains(text)) announced.add(text);
    }
  }

  private void record(AccessibilityEvent event) {
    int type = event.getEventType();
    if (type == AccessibilityEvent.TYPE_ANNOUNCEMENT) {
      announce("announce " + JSONObject.quote(joined(event.getText())));
      return;
    }
    if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
      AccessibilityNodeInfo source = event.getSource();
      if (source == null || source.getLiveRegion() == android.view.View.ACCESSIBILITY_LIVE_REGION_NONE) return;
      source.refresh();
      String spoken = spoken(source);
      if (!spoken.isEmpty()) announce((source.getLiveRegion() == android.view.View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE ? "assertive " : "polite ") + JSONObject.quote(spoken));
      return;
    }
    if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED && event.getSource() != null && event.getSource().getPaneTitle() != null) {
      announce("pane " + JSONObject.quote(text(event.getSource().getPaneTitle())));
      return;
    }
    if (type != AccessibilityEvent.TYPE_VIEW_TEXT_TRAVERSED_AT_MOVEMENT_GRANULARITY) return;
    try {
      JSONObject entry = new JSONObject();
      entry.put("from", event.getFromIndex());
      entry.put("to", event.getToIndex());
      entry.put("granularity", event.getMovementGranularity());
      AccessibilityNodeInfo source = event.getSource();
      String text = event.getText().isEmpty() ? "" : String.valueOf(event.getText().get(0));
      if (text.isEmpty() && source != null) text = text(source.getText());
      entry.put("text", text);
      synchronized (traversed) {
        traversed.add(entry);
      }
    } catch (JSONException ignored) {
    }
  }

  private void mark(String text) {
    String log = arguments.getString("log", "");
    if (log.isEmpty()) return;
    try {
      HttpURLConnection connection = (HttpURLConnection) new URL(log).openConnection();
      connection.setRequestMethod("POST");
      connection.setConnectTimeout(3000);
      connection.setReadTimeout(3000);
      connection.setDoOutput(true);
      try (OutputStream body = connection.getOutputStream()) {
        body.write(text.getBytes(StandardCharsets.UTF_8));
      }
      connection.getResponseCode();
      connection.disconnect();
    } catch (Exception ignored) {
    }
  }

  private void settle() {
    try {
      automation.waitForIdle(300, 5000);
    } catch (Exception ignored) {
    }
  }

  private interface Test {
    boolean matches(AccessibilityNodeInfo node);
  }

  private static AccessibilityNodeInfo search(AccessibilityNodeInfo root, Test test) {
    ArrayDeque<AccessibilityNodeInfo> stack = new ArrayDeque<>();
    stack.push(root);
    while (!stack.isEmpty()) {
      AccessibilityNodeInfo node = stack.pop();
      if (test.matches(node)) return node;
      for (int index = node.getChildCount() - 1; index >= 0; index--) {
        AccessibilityNodeInfo child = node.getChild(index);
        if (child != null) stack.push(child);
      }
    }
    return null;
  }

  private static String text(CharSequence value) {
    return value == null ? "" : value.toString();
  }

  private static String joined(List<CharSequence> parts) {
    StringBuilder out = new StringBuilder();
    for (CharSequence part : parts) out.append(text(part));
    return out.toString();
  }

  private static String roleDescription(AccessibilityNodeInfo node) {
    CharSequence extra = node.getExtras().getCharSequence("AccessibilityNodeInfo.roleDescription");
    if (extra != null) return extra.toString();
    try {
      Object value = AccessibilityNodeInfo.class.getMethod("getRoleDescription").invoke(node);
      return value == null ? "" : value.toString();
    } catch (ReflectiveOperationException ignored) {
      return "";
    }
  }

  private static void collectRoles(AccessibilityNodeInfo node, JSONArray out) throws JSONException {
    String role = roleDescription(node);
    if (!role.isEmpty()) {
      out.put(describe(node));
    }
    for (int index = 0; index < node.getChildCount(); index++) {
      AccessibilityNodeInfo child = node.getChild(index);
      if (child != null) collectRoles(child, out);
    }
  }

  private static void collectCollections(AccessibilityNodeInfo node, JSONArray out) throws JSONException {
    AccessibilityNodeInfo.CollectionInfo collection = node.getCollectionInfo();
    AccessibilityNodeInfo.CollectionItemInfo item = node.getCollectionItemInfo();
    if (collection != null || item != null) {
      JSONObject entry = (JSONObject) describe(node);
      if (collection != null) {
        entry.put("collection", collection.getRowCount() + "x" + collection.getColumnCount()
            + (collection.isHierarchical() ? " hierarchical" : "") + " mode " + collection.getSelectionMode());
      }
      if (item != null) {
        entry.put("item", "row " + item.getRowIndex() + "+" + item.getRowSpan() + " column " + item.getColumnIndex() + "+"
            + item.getColumnSpan() + (item.isHeading() ? " heading" : "") + (item.isSelected() ? " selected" : ""));
      }
      out.put(entry);
    }
    for (int index = 0; index < node.getChildCount(); index++) {
      AccessibilityNodeInfo child = node.getChild(index);
      if (child != null) collectCollections(child, out);
    }
  }

  private static boolean isActionable(AccessibilityNodeInfo node) {
    return node.isClickable() || node.isLongClickable() || node.isFocusable() || node.isScreenReaderFocusable();
  }

  private static String spoken(AccessibilityNodeInfo node) {
    String label = text(node.getContentDescription()).trim();
    if (!label.isEmpty()) return label;
    String own = text(node.getText()).trim();
    if (!own.isEmpty()) return own;
    if (node.isEditable()) return text(node.getHintText()).trim();
    List<String> parts = new ArrayList<>();
    for (int index = 0; index < node.getChildCount(); index++) {
      AccessibilityNodeInfo child = node.getChild(index);
      if (child == null || !child.isVisibleToUser() || isActionable(child)) continue;
      String part = spoken(child);
      if (!part.isEmpty()) parts.add(part);
    }
    return String.join(" ", parts);
  }

  private JSONArray read(int limit, String find) throws JSONException {
    automation.clearCache();
    AccessibilityNodeInfo window = automation.getRootInActiveWindow();
    JSONArray out = new JSONArray();
    if (window == null) return out;
    AccessibilityNodeInfo focused = search(window, AccessibilityNodeInfo::isAccessibilityFocused);
    if (focused != null) focused.performAction(AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS);
    AccessibilityNodeInfo carrier = search(window, node -> node.getExtras().containsKey(ELEMENTS));
    AccessibilityNodeInfo pivot = carrier == null ? window : carrier;
    if (!find.isEmpty()) {
      pivot = named(find, false);
      if (pivot == null) return out;
      JSONObject first = (JSONObject) describe(pivot);
      first.put("spoken", spoken(pivot));
      out.put(first);
    }
    while (out.length() < limit) {
      Bundle bundle = new Bundle();
      bundle.putString(AccessibilityNodeInfo.ACTION_ARGUMENT_HTML_ELEMENT_STRING, "");
      if (!pivot.performAction(AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT, bundle)) break;
      SystemClock.sleep(150);
      automation.clearCache();
      AccessibilityNodeInfo root = automation.getRootInActiveWindow();
      AccessibilityNodeInfo next = root == null ? null : search(root, AccessibilityNodeInfo::isAccessibilityFocused);
      if (next == null || next.equals(pivot)) break;
      JSONObject entry = (JSONObject) describe(next);
      entry.put("spoken", spoken(next));
      out.put(entry);
      pivot = next;
    }
    return out;
  }

  private static Object describe(AccessibilityNodeInfo node) throws JSONException {
    if (node == null) return JSONObject.NULL;
    node.refresh();
    JSONObject out = new JSONObject();
    out.put("class", text(node.getClassName()));
    out.put("text", text(node.getText()));
    out.put("label", text(node.getContentDescription()));
    String role = roleDescription(node);
    if (!role.isEmpty()) out.put("role", role);
    if (node.isChecked()) out.put("checked", true);
    if (node.isSelected()) out.put("selected", true);
    if (node.isFocused()) out.put("focused", true);
    AccessibilityNodeInfo.RangeInfo range = node.getRangeInfo();
    if (range != null) out.put("range", range.getCurrent());
    return out;
  }

  private AccessibilityNodeInfo named(String find, boolean editable) {
    long deadline = SystemClock.uptimeMillis() + 8000;
    while (true) {
      automation.clearCache();
      AccessibilityNodeInfo root = automation.getRootInActiveWindow();
      AccessibilityNodeInfo found = root == null ? null : search(root, node -> (!editable || node.isEditable()) && (find.equals(text(node.getText()))
          || find.equals(text(node.getContentDescription())) || find.equals(text(node.getHintText()))
          || (text(node.getHintText()) + " ").startsWith(find + " ")));
      if (found != null || SystemClock.uptimeMillis() > deadline) return found;
      SystemClock.sleep(250);
    }
  }

  private AccessibilityNodeInfo target(JSONObject step) {
    String find = step.optString("find", "");
    if (!find.isEmpty()) return named(find, step.optString("action").equals("setText"));
    automation.clearCache();
    AccessibilityNodeInfo root = automation.getRootInActiveWindow();
    if (root == null) return null;
    if (step.optString("action").equals("setText")) return search(root, AccessibilityNodeInfo::isEditable);
    AccessibilityNodeInfo focused = search(root, AccessibilityNodeInfo::isAccessibilityFocused);
    if (focused != null) return focused;
    AccessibilityNodeInfo carrier = search(root, node -> node.getExtras().containsKey(ELEMENTS));
    return carrier == null ? root : carrier;
  }

  private boolean perform(AccessibilityNodeInfo node, JSONObject step) {
    Bundle bundle = new Bundle();
    int action;
    switch (step.optString("action")) {
      case "click" -> action = AccessibilityNodeInfo.ACTION_CLICK;
      case "longClick" -> action = AccessibilityNodeInfo.ACTION_LONG_CLICK;
      case "focus" -> action = AccessibilityNodeInfo.ACTION_FOCUS;
      case "a11yFocus" -> action = AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS;
      case "scrollForward" -> action = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
      case "scrollBackward" -> action = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
      case "dismiss" -> action = AccessibilityNodeInfo.ACTION_DISMISS;
      case "expand" -> action = AccessibilityNodeInfo.ACTION_EXPAND;
      case "collapse" -> action = AccessibilityNodeInfo.ACTION_COLLAPSE;
      case "next", "previous" -> {
        action = step.optString("action").equals("next")
            ? AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT
            : AccessibilityNodeInfo.ACTION_PREVIOUS_HTML_ELEMENT;
        bundle.putString(AccessibilityNodeInfo.ACTION_ARGUMENT_HTML_ELEMENT_STRING, step.optString("arg"));
      }
      case "nextGranularity", "previousGranularity" -> {
        action = step.optString("action").equals("nextGranularity")
            ? AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY
            : AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY;
        bundle.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT, step.optInt("arg"));
      }
      case "setProgress" -> {
        action = android.R.id.accessibilityActionSetProgress;
        bundle.putFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE, (float) step.optDouble("arg"));
      }
      case "setText" -> {
        action = AccessibilityNodeInfo.ACTION_SET_TEXT;
        bundle.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, step.optString("arg"));
      }
      default -> {
        return false;
      }
    }
    return node.performAction(action, bundle);
  }

  private JSONArray step(JSONObject step) throws JSONException {
    JSONArray out = new JSONArray();
    int repeat = Math.max(1, step.optInt("repeat", 1));
    for (int index = 0; index < repeat; index++) {
      synchronized (traversed) {
        traversed.clear();
      }
      synchronized (announced) {
        announced.clear();
      }
      String action = step.optString("action");
      if (action.equals("read") || action.equals("roles") || action.equals("collections")) {
        JSONObject entry = new JSONObject();
        entry.put("target", JSONObject.NULL);
        entry.put("ok", true);
        JSONArray listed = new JSONArray();
        if (action.equals("roles") || action.equals("collections")) {
          automation.clearCache();
          AccessibilityNodeInfo window = automation.getRootInActiveWindow();
          AccessibilityNodeInfo carrier = window == null ? null : search(window, node -> node.getExtras().containsKey(ELEMENTS));
          if (carrier != null && action.equals("roles")) collectRoles(carrier, listed);
          if (carrier != null && action.equals("collections")) collectCollections(carrier, listed);
        } else {
          listed = read(step.optInt("arg", 100), step.optString("find", ""));
        }
        entry.put("read", listed);
        entry.put("focus", JSONObject.NULL);
        entry.put("input", JSONObject.NULL);
        entry.put("traversed", new JSONArray());
        entry.put("announced", new JSONArray());
        out.put(entry);
        continue;
      }
      if (action.equals("wait")) SystemClock.sleep(step.optInt("arg", 1000));
      boolean global = action.equals("observe") || action.equals("back") || action.equals("wait");
      AccessibilityNodeInfo node = global ? null : target(step);
      JSONObject entry = new JSONObject();
      entry.put("target", describe(node));
      boolean done = action.equals("observe") || action.equals("wait")
          || (action.equals("back") && automation.performGlobalAction(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK))
          || (node != null && perform(node, step));
      entry.put("ok", done);
      if (done && !step.optString("until").isEmpty()) named(step.optString("until"), false);
      settle();
      SystemClock.sleep(800);
      automation.clearCache();
      AccessibilityNodeInfo window = automation.getRootInActiveWindow();
      entry.put("focus", describe(window == null ? null : search(window, AccessibilityNodeInfo::isAccessibilityFocused)));
      entry.put("input", describe(window == null ? null : search(window, AccessibilityNodeInfo::isFocused)));
      synchronized (traversed) {
        entry.put("traversed", new JSONArray(traversed));
      }
      synchronized (announced) {
        entry.put("announced", new JSONArray(announced));
      }
      out.put(entry);
      if (!done) break;
      step.remove("find");
    }
    return out;
  }
}
