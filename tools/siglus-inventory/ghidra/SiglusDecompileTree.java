// Read-only headless Ghidra decompiler that walks direct callees breadth-first.
// Writes raw decompiled C output to ignored local storage (never committed).
// Usage args: <outputTxtPath> <maxDepth> <maxFunctions> <va1> [<va2> ...]
// Callees that are thunks/external/library-like (no body or > 40 KiB) are listed but not expanded.

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.FunctionManager;

import java.io.BufferedWriter;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Set;

public class SiglusDecompileTree extends GhidraScript {
    @Override
    public void run() throws Exception {
        String[] args = getScriptArgs();
        if (args.length < 4) throw new IllegalArgumentException("Usage: outputPath maxDepth maxFunctions va1 [va2 ...]");
        Path outPath = Path.of(args[0]).toAbsolutePath();
        int maxDepth = Integer.parseInt(args[1]);
        int maxFunctions = Integer.parseInt(args[2]);
        Files.createDirectories(outPath.getParent());

        FunctionManager fm = currentProgram.getFunctionManager();
        DecompInterface ifc = new DecompInterface();
        ifc.openProgram(currentProgram);
        ArrayDeque<Object[]> queue = new ArrayDeque<>();
        Set<Address> seen = new HashSet<>();
        for (int i = 3; i < args.length; i++) {
            Address addr = toAddr(args[i]);
            Function fn = fm.getFunctionAt(addr);
            if (fn == null) fn = fm.getFunctionContaining(addr);
            if (fn != null && seen.add(fn.getEntryPoint())) queue.add(new Object[] {fn, 0, args[i]});
        }
        int count = 0;
        try (PrintWriter out = new PrintWriter(new BufferedWriter(
            new OutputStreamWriter(new FileOutputStream(outPath.toFile()), StandardCharsets.UTF_8)))) {
            while (!queue.isEmpty() && count < maxFunctions) {
                monitor.checkCancelled();
                Object[] item = queue.poll();
                Function fn = (Function) item[0];
                int depth = (Integer) item[1];
                count++;
                out.println("================================================================");
                out.printf("FUNCTION %s depth=%d name=%s bytes=%d%n",
                    fn.getEntryPoint(), depth, fn.getName(true), fn.getBody().getNumAddresses());
                StringBuilder callees = new StringBuilder();
                for (Function c : fn.getCalledFunctions(monitor)) {
                    callees.append(c.getEntryPoint()).append(c.isThunk() || c.isExternal() ? "(ext)" : "").append(' ');
                    if (depth + 1 > maxDepth) continue;
                    if (c.isExternal() || c.isThunk()) continue;
                    if (c.getBody().getNumAddresses() > 40960) continue;
                    if (seen.add(c.getEntryPoint())) queue.add(new Object[] {c, depth + 1, c.getEntryPoint().toString()});
                }
                out.println("CALLEES " + callees);
                DecompileResults res = ifc.decompileFunction(fn, 90, monitor);
                if (res != null && res.decompileCompleted() && res.getDecompiledFunction() != null) {
                    out.println(res.getDecompiledFunction().getC());
                } else {
                    out.println("DECOMPILE_FAILED: " + (res != null ? res.getErrorMessage() : "null"));
                }
            }
        } finally {
            ifc.dispose();
        }
        println("SIGLUS_DECOMPILE_TREE_OK count=" + count);
    }
}
