import express from "express";
import { createEngineFromFile } from "json-rule-engine-csv";

const engine = await createEngineFromFile({ csvFile: "./schema.csv" });
const app = express();
app.use(express.json());
app.post("/validate", (request, response) => {
  const result = engine.isValid(request.body);
  response.status(result.valid ? 200 : 422).json(result);
});
app.listen(3000);

