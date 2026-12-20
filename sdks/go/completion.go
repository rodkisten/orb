package orbplugin

import (
	"encoding/json"
	"errors"
	"io"
)

type CompletionRequest struct {
	Protocol int      `json:"protocol"`
	Method   string   `json:"method"`
	Args     []string `json:"args"`
	Cursor   int      `json:"cursor"`
	Prefix   string   `json:"prefix"`
}
type CompletionItem struct {
	Value       string `json:"value"`
	Description string `json:"description,omitempty"`
	Kind        string `json:"kind,omitempty"`
}

// HandleCompletion handles OPP requests independently of Cobra.
func HandleCompletion(args []string, in io.Reader, out io.Writer, provider func(CompletionRequest) ([]CompletionItem, error)) (bool, error) {
	if len(args) != 2 || args[0] != "__orb" || args[1] != "complete" {
		return false, nil
	}
	data, err := io.ReadAll(io.LimitReader(in, 65537))
	if err != nil {
		return true, err
	}
	if len(data) > 65536 {
		return true, errors.New("completion request too large")
	}
	var request CompletionRequest
	if err = json.Unmarshal(data, &request); err != nil {
		return true, err
	}
	if request.Protocol != 1 || request.Method != "complete" || request.Args == nil || request.Cursor < 0 || request.Cursor > len(request.Args) {
		return true, errors.New("invalid completion request")
	}
	items, err := provider(request)
	if err != nil {
		return true, err
	}
	if items == nil {
		items = []CompletionItem{}
	}
	if len(items) > 100 {
		items = items[:100]
	}
	data, err = json.Marshal(Object{"items": items})
	if err != nil {
		return true, err
	}
	if len(data)+1 > 65536 {
		return true, errors.New("completion response too large")
	}
	_, err = out.Write(append(data, '\n'))
	return true, err
}
