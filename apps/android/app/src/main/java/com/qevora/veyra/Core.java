package com.qevora.veyra;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** Starts the Qore part and passes lines to and from it. If it stops, the next question starts it again. */
final class Core {
    private final File program, folder;
    private final Consumer<String> answer;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Set<Long> waiting = new HashSet<>();
    private Process process;
    private JSONObject opened;
    private int falls;

    /** Android only runs programs from the folder where it unpacks an app's native files. */
    Core(File program, File folder, Consumer<String> answer) { this.program = program; this.folder = folder; this.answer = answer; }

    void ask(String line) { writer.execute(() -> send(line)); }

    private void send(String line) {
        long n;
        try {
            JSONObject m = new JSONObject(line);
            n = m.getLong("n");
            Process own = start();
            if (own == null) { fail(n); return; }
            if ("open".equals(m.optString("op"))) opened = m;
            synchronized (waiting) { waiting.add(n); }
            write(own, line);
        } catch (JSONException | IOException e) { stopped(process); }
    }

    private static void write(Process to, String line) throws IOException {
        OutputStream out = to.getOutputStream();
        out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private Process start() {
        synchronized (waiting) { if (process != null) return process; }
        if (falls > 4 || !program.exists()) return null;
        try {
            Process own = new ProcessBuilder(program.getPath(), folder.getPath()).start();
            synchronized (waiting) { process = own; }
            listen(own);
            // A new start has to know whose chats to open.
            if (opened != null) write(own, new JSONObject(opened.toString()).put("n", -1).toString());
            return own;
        } catch (IOException | JSONException e) { falls++; return null; }
    }

    private void listen(Process own) {
        new Thread(() -> {
            try (BufferedReader in = new BufferedReader(new InputStreamReader(own.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = in.readLine()) != null; ) {
                    boolean asked;
                    try { long n = new JSONObject(line).getLong("n"); synchronized (waiting) { asked = waiting.remove(n); } }
                    catch (JSONException e) { continue; }
                    if (asked) answer.accept(line);
                }
            } catch (IOException ignored) { }
            stopped(own);
        }, "veyra-core").start();
    }

    private void stopped(Process own) {
        Set<Long> left;
        synchronized (waiting) {
            if (own == null || process != own) return;
            process = null;
            falls++;
            left = new HashSet<>(waiting);
            waiting.clear();
        }
        own.destroy();
        for (long n : left) fail(n);
    }

    private void fail(long n) { answer.accept("{\"n\":" + n + ",\"ok\":false,\"value\":null}"); }

    void stop() {
        writer.shutdown();
        synchronized (waiting) { if (process != null) process.destroy(); process = null; waiting.clear(); }
    }
}
